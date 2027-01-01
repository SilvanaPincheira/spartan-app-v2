import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

const TAMANO_PAGINA = 500;
const TAMANO_LOTE = 100;
const MAX_ANTIGUEDAD_MINUTOS = 30;
const DIA_MS = 86_400_000;

type PrecioSap = {
  codigo_cliente: string;
  nombre_cliente: string | null;
  codigo_articulo: string;
  descripcion_articulo: string | null;
  precio_especial: number;
  precio_lista: number | null;
  fecha_vencimiento: string;
  ejecutivo: string | null;
};

function respuesta(data: object, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function fechaChile(ahora = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ahora);

  const parte = (tipo: string) =>
    partes.find((p) => p.type === tipo)?.value ?? "";

  return `${parte("year")}-${parte("month")}-${parte("day")}`;
}

function fechaCalendarioMs(fecha: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    throw new Error("Fecha SAP inválida");
  }

  const ms = Date.parse(fecha + "T00:00:00Z");

  if (
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== fecha
  ) {
    throw new Error("Fecha SAP inválida");
  }

  return ms;
}

function sumarDias(fecha: string, dias: number): string {
  return new Date(fechaCalendarioMs(fecha) + dias * DIA_MS)
    .toISOString()
    .slice(0, 10);
}

function numero(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) throw new Error("Precio SAP inválido");
  return n;
}

function construirRegistro(
  p: PrecioSap,
  nombreCliente: string,
  ejecutivo: string,
  hoy: string
) {
  const fecha = p.fecha_vencimiento;
  const fechaOrden = fechaCalendarioMs(fecha);
  const diasRestantes = (fechaOrden - fechaCalendarioMs(hoy)) / DIA_MS;

  return {
    codigoSN: p.codigo_cliente,
    nombreSN: nombreCliente || p.nombre_cliente || "",
    articulo: p.codigo_articulo,
    descripcion: p.descripcion_articulo ?? "",
    precioEspecial: numero(p.precio_especial),
    precioLista: numero(p.precio_lista),
    fechaVencimiento: fecha.split("-").reverse().join("-"),
    fechaOrden,
    diasRestantes,
    ejecutivo,
    estado:
      diasRestantes < 0
        ? ("VENCIDO" as const)
        : diasRestantes <= 30
          ? ("URGENTE" as const)
          : ("PROXIMO" as const),
  };
}

type Registro = ReturnType<typeof construirRegistro>;

function ordenarRegistros(registros: Registro[]): Registro[] {
  return registros.sort((a, b) => {
    const aVencido = a.diasRestantes < 0;
    const bVencido = b.diasRestantes < 0;

    if (aVencido !== bVencido) return aVencido ? 1 : -1;

    const diferencia = aVencido
      ? b.diasRestantes - a.diasRestantes
      : a.diasRestantes - b.diasRestantes;

    return diferencia ||
      a.codigoSN.localeCompare(b.codigoSN) ||
      a.articulo.localeCompare(b.articulo);
  });
}

function resumir(registros: Registro[]) {
  return {
    total: registros.length,
    proximos30: registros.filter(
      (r) => r.diasRestantes >= 0 && r.diasRestantes <= 30
    ).length,
    proximos60: registros.filter(
      (r) => r.diasRestantes >= 31 && r.diasRestantes <= 60
    ).length,
    vencidos: registros.filter((r) => r.diasRestantes < 0).length,
  };
}

async function ultimaSincronizacion(db: SupabaseClient): Promise<string | null> {
  const { data, error } = await db
    .from("precios_especiales")
    .select("sincronizado_en")
    .eq("presente_sap", true)
    .order("sincronizado_en", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data?.sincronizado_en ?? null;
}

function sincronizacionVigente(sync: string | null): sync is string {
  if (!sync) return false;

  const minutos = (Date.now() - Date.parse(sync)) / 60000;

  return (
    Number.isFinite(minutos) &&
    minutos >= 0 &&
    minutos <= MAX_ANTIGUEDAD_MINUTOS
  );
}

export async function GET(req: NextRequest) {
  try {
    const soloResumen = req.nextUrl.searchParams.get("resumen") === "true";

    // 1. Autenticar al usuario real de la sesión.
    const auth = createRouteHandlerClient({ cookies });
    const {
      data: { user },
      error: authError,
    } = await auth.auth.getUser();

    const correoUsuario = (user?.email ?? "").trim().toLowerCase();

    if (authError || !user || !correoUsuario) {
      return respuesta({ ok: false, error: "Usuario no autenticado" }, 401);
    }

    // 2. Conexión exclusiva del servidor (no enviar la clave al navegador).
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error("Falta configuración de Supabase");
    }

    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // 3. Validar ejecutivo activo.
    const { data: ejecutivoData, error: ejecutivoError } = await db
      .from("ejecutivos")
      .select("nombre")
      .eq("email", correoUsuario)
      .eq("activo", true)
      .maybeSingle();

    if (ejecutivoError) throw ejecutivoError;

    if (!ejecutivoData?.nombre) {
      return respuesta({ ok: false, error: "Ejecutivo no autorizado" }, 403);
    }

    // 4. Autorizar solamente las correspondencias SAP validadas.
    const { data: correspondencias, error: correspondenciaError } = await db
      .from("ejecutivos_correspondencias")
      .select("slpcode")
      .eq("email_ejecutivo", correoUsuario)
      .eq("validado", true);

    if (correspondenciaError) throw correspondenciaError;

    const codigosEjecutivos = [
      ...new Set(
        (correspondencias ?? [])
          .map((r) => r.slpcode)
          .filter((n): n is number => typeof n === "number" && Number.isInteger(n))
      ),
    ];

    if (!codigosEjecutivos.length) {
      return respuesta({
        ok: false,
        error: "Ejecutivo sin correspondencia SAP validada",
      }, 403);
    }

    // 5. Comprobar que el Worker haya sincronizado recientemente.
    const sync = await ultimaSincronizacion(db);

    if (!sincronizacionVigente(sync)) {
      return respuesta({
        ok: false,
        error: "Los precios especiales no están actualizados. Intente nuevamente.",
      }, 503);
    }

    // 6. Leer la cartera ACTUAL: mismo criterio de autorización que la NV.
    const clientes = new Map<string, string>();

    for (let desde = 0; ; desde += TAMANO_PAGINA) {
      const { data: filas, error } = await db
        .from("clientes_sn")
        .select("codigo_cliente,nombre_cliente")
        .eq("activo", true)
        .eq("email_ejecutivo", correoUsuario)
        .in("slpcode", codigosEjecutivos)
        .order("codigo_cliente", { ascending: true })
        .range(desde, desde + TAMANO_PAGINA - 1);

      if (error) throw error;

      for (const fila of filas ?? []) {
        clientes.set(fila.codigo_cliente, fila.nombre_cliente ?? "");
      }

      if (!filas || filas.length < TAMANO_PAGINA) break;
    }

    // 7. Precios presentes en SAP: vencidos y próximos 60 días.
    // Las fechas NULL no vencen y no pertenecen a este módulo.
    const hoy = fechaChile();
    const limite = sumarDias(hoy, 60);
    const codigos = [...clientes.keys()];
    const registros: Registro[] = [];

    for (let i = 0; i < codigos.length; i += TAMANO_LOTE) {
      const lote = codigos.slice(i, i + TAMANO_LOTE);

      for (let desde = 0; ; desde += TAMANO_PAGINA) {
        const { data: filas, error } = await db
          .from("precios_especiales")
          .select(
            "codigo_cliente,nombre_cliente,codigo_articulo,descripcion_articulo,precio_especial,precio_lista,fecha_vencimiento,ejecutivo"
          )
          .eq("presente_sap", true)
          .eq("sincronizado_en", sync)
          .in("codigo_cliente", lote)
          .lte("fecha_vencimiento", limite)
          .order("codigo_cliente", { ascending: true })
          .order("codigo_articulo", { ascending: true })
          .range(desde, desde + TAMANO_PAGINA - 1);

        if (error) throw error;

        for (const fila of (filas ?? []) as PrecioSap[]) {
          if (!fila.fecha_vencimiento) continue;
          // Defensa adicional: solo códigos autorizados, incluso al paginar.
          if (!clientes.has(fila.codigo_cliente)) continue;

          registros.push(
            construirRegistro(
              fila,
              clientes.get(fila.codigo_cliente) ?? "",
              ejecutivoData.nombre,
              hoy
            )
          );
        }

        if (!filas || filas.length < TAMANO_PAGINA) break;
      }
    }

    // Evitar resultados incompletos si el Worker cambió el snapshot
    // mientras esta consulta paginada estaba en curso.
    const syncFinal = await ultimaSincronizacion(db);

    if (syncFinal !== sync || !sincronizacionVigente(syncFinal)) {
      return respuesta({
        ok: false,
        error: "Los precios se están actualizando. Recargue la página en unos segundos.",
      }, 503);
    }

    ordenarRegistros(registros);

    // 8. Contrato original: la página y BadgePreciosVencidos no cambian.
    const base = {
      ok: true,
      ejecutivo: ejecutivoData.nombre,
      correoUsuario,
      resumen: resumir(registros),
      source: "supabase",
      ultimaSincronizacion: sync,
    };

    return respuesta(soloResumen ? base : { ...base, data: registros });
  } catch (error: unknown) {
    console.error("Error API vencimientos:", error);

    return respuesta({
      ok: false,
      error: "No se pudieron consultar los vencimientos de precios especiales",
    }, 500);
  }
}
