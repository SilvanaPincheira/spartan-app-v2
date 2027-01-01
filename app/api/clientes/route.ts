import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";

const TAMANO_PAGINA = 500;

function respuestaClientes(data: any[]) {
  return NextResponse.json(
    {
      success: true,
      count: data.length,
      data,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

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
        { error: "No autenticado" },
        { status: 401 }
      );
    }

    const email = user.email?.toLowerCase().trim() ?? "";

    if (!email) {
      return NextResponse.json(
        { error: "Usuario sin correo registrado" },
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
    // 3. VALIDAR EJECUTIVO ACTIVO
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
      return respuestaClientes([]);
    }

    // ==========================================
    // 4. OBTENER CÓDIGOS SAP AUTORIZADOS
    // ==========================================

    const { data: correspondencias, error: errorCorrespondencias } =
      await db
        .from("ejecutivos_correspondencias")
        .select("slpcode")
        .eq("email_ejecutivo", email)
        .eq("validado", true);

    if (errorCorrespondencias) {
      throw errorCorrespondencias;
    }

    const codigosEjecutivos =
      (correspondencias ?? []).map((e) => e.slpcode);

    if (!codigosEjecutivos.length) {
      return respuestaClientes([]);
    }

    // ==========================================
    // 5. CONSULTAR CLIENTES DESDE SUPABASE
    // ==========================================
    //
    // Solo clientes activos correspondientes
    // al ejecutivo autenticado.
    //
    // Consulta paginada para evitar el límite
    // de registros por solicitud.
    // ==========================================

    const clientes: any[] = [];

    let desde = 0;

    while (true) {
      const { data: filas, error } = await db
        .from("clientes_sn")
        .select(`
          codigo_cliente,
          nombre_cliente,
          rut,
          ejecutivo,
          direccion,
          comuna,
          ciudad
        `)
        .eq("activo", true)
        .eq("email_ejecutivo", email)
        .in("slpcode", codigosEjecutivos)
        .order("codigo_cliente", { ascending: true })
        .range(desde, desde + TAMANO_PAGINA - 1);

      if (error) {
        throw error;
      }

      clientes.push(...(filas ?? []));

      if (!filas || filas.length < TAMANO_PAGINA) {
        break;
      }

      desde += TAMANO_PAGINA;
    }

    // ==========================================
    // 6. CONSERVAR CONTRATO ORIGINAL
    // ==========================================

    const data = clientes.map((r) => ({
      cardcode: r.codigo_cliente ?? "",
      cardname: r.nombre_cliente ?? "",
      rut: r.rut ?? "",
      ejecutivo: r.ejecutivo ?? "",
      direccion: r.direccion ?? "",
      comuna: r.comuna ?? "",
      ciudad: r.ciudad ?? "",
    }));

    // ==========================================
    // 7. RESPUESTA FINAL
    // ==========================================

    return respuestaClientes(data);

  } catch (err: any) {
    console.error("Error /api/clientes:", err);

    return NextResponse.json(
      {
        error: "No se pudo leer Clientes",
        details: "Error consultando el maestro de clientes",
      },
      { status: 500 }
    );
  }
}