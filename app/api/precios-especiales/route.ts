import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

const TAMANO_PAGINA = 500;
const TAMANO_LOTE = 100;
const MAX_ANTIGUEDAD_MINUTOS = 30;

export async function GET() {
  try {
    // ==========================================
    // 1. AUTENTICAR USUARIO
    // ==========================================

    const auth = createRouteHandlerClient({ cookies });

    const {
      data: { user },
      error: authError,
    } = await auth.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { success: false, error: "No autenticado" },
        { status: 401 }
      );
    }

    const email = user.email?.toLowerCase().trim() ?? "";

    if (!email) {
      return NextResponse.json(
        { success: false, error: "Usuario sin correo registrado" },
        { status: 403 }
      );
    }

    // ==========================================
    // 2. CONEXIÓN SEGURA A SUPABASE
    // ==========================================

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error("Falta configuración de Supabase");
    }

    const db = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    // ==========================================
    // 3. VERIFICAR EJECUTIVO ACTIVO
    // ==========================================

    const { data: ejecutivos, error: ejecutivoError } =
      await db
        .from("ejecutivos")
        .select("id")
        .eq("email", email)
        .eq("activo", true)
        .limit(1);

    if (ejecutivoError) {
      throw ejecutivoError;
    }

    if (!ejecutivos?.length) {
      return NextResponse.json(
        {
          success: false,
          error: "Ejecutivo no autorizado",
        },
        { status: 403 }
      );
    }

    // ==========================================
    // 4. OBTENER CÓDIGOS SAP AUTORIZADOS
    // ==========================================

    const { data: correspondencias, error: correspondenciaError } =
      await db
        .from("ejecutivos_correspondencias")
        .select("slpcode")
        .eq("email_ejecutivo", email)
        .eq("validado", true);

    if (correspondenciaError) {
      throw correspondenciaError;
    }

    const codigosEjecutivos = [
      ...new Set(
        (correspondencias ?? []).map((r) => r.slpcode)
      ),
    ];

    if (!codigosEjecutivos.length) {
      return NextResponse.json(
        {
          success: false,
          error: "Ejecutivo sin correspondencia SAP validada",
        },
        { status: 403 }
      );
    }

    // ==========================================
    // 5. VERIFICAR ÚLTIMA SINCRONIZACIÓN
    // ==========================================

    const { data: sincronizacion, error: errorSync } =
      await db
        .from("precios_especiales")
        .select("sincronizado_en")
        .eq("presente_sap", true)
        .order("sincronizado_en", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (errorSync || !sincronizacion?.sincronizado_en) {
      return NextResponse.json(
        {
          success: false,
          error: "No se pudo verificar la sincronización de precios",
        },
        { status: 503 }
      );
    }

    const antiguedadMinutos =
      (Date.now() -
        new Date(sincronizacion.sincronizado_en).getTime()) /
      60000;

    if (
      !Number.isFinite(antiguedadMinutos) ||
      antiguedadMinutos < 0 ||
      antiguedadMinutos > MAX_ANTIGUEDAD_MINUTOS
    ) {
      return NextResponse.json(
        {
          success: false,
          error: "Los precios especiales no están actualizados",
        },
        { status: 503 }
      );
    }

    // ==========================================
    // 6. OBTENER CLIENTES DEL EJECUTIVO
    // ==========================================

    const codigosClientes: string[] = [];

    let desde = 0;

    while (true) {
      const { data: clientes, error } = await db
        .from("clientes_sn")
        .select("codigo_cliente")
        .eq("activo", true)
        .eq("email_ejecutivo", email)
        .in("slpcode", codigosEjecutivos)
        .order("codigo_cliente", { ascending: true })
        .range(desde, desde + TAMANO_PAGINA - 1);

      if (error) {
        throw error;
      }

      codigosClientes.push(
        ...(clientes ?? []).map((c) => c.codigo_cliente)
      );

      if (!clientes || clientes.length < TAMANO_PAGINA) {
        break;
      }

      desde += TAMANO_PAGINA;
    }

    const clientesUnicos = [...new Set(codigosClientes)];

    // ==========================================
    // 7. CONSULTAR PRECIOS ESPECIALES
    // ==========================================

    const precios: any[] = [];

    for (
      let i = 0;
      i < clientesUnicos.length;
      i += TAMANO_LOTE
    ) {
      const lote = clientesUnicos.slice(
        i,
        i + TAMANO_LOTE
      );

      let inicio = 0;

      while (true) {
        const { data: filas, error } = await db
          .from("precios_especiales")
          .select(`
            codigo_cliente,
            codigo_articulo,
            descripcion_articulo,
            precio_especial,
            fecha_inicio,
            fecha_vencimiento,
            moneda,
            valido_sap,
            tiene_periodos
          `)
          .eq("presente_sap", true)
          .in("codigo_cliente", lote)
          .order("codigo_cliente", { ascending: true })
          .order("codigo_articulo", { ascending: true })
          .range(inicio, inicio + TAMANO_PAGINA - 1);

        if (error) {
          throw error;
        }

        precios.push(...(filas ?? []));

        if (!filas || filas.length < TAMANO_PAGINA) {
          break;
        }

        inicio += TAMANO_PAGINA;
      }
    }

    // ==========================================
    // 8. CONTRATO PARA SPARTANONE
    // ==========================================

    const data = precios.map((p) => ({
      codigoSN: p.codigo_cliente,
      articulo: p.codigo_articulo,
      descripcion: p.descripcion_articulo,
      precio: Number(p.precio_especial),
      fechaInicio: p.fecha_inicio ?? "",
      vencimiento: p.fecha_vencimiento ?? "",
      moneda: p.moneda,
      validoSap: p.valido_sap,
      tienePeriodos: p.tiene_periodos,
    }));

    // ==========================================
    // 9. RESPUESTA FINAL
    // ==========================================

    return NextResponse.json(
      {
        success: true,
        source: "supabase",
        count: data.length,
        ultimaSincronizacion:
          sincronizacion.sincronizado_en,
        data,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

  } catch (err) {
    console.error(
      "Error /api/precios-especiales:",
      err
    );

    return NextResponse.json(
      {
        success: false,
        error: "No se pudieron consultar los precios especiales",
      },
      { status: 500 }
    );
  }
}