
import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { cookies } from "next/headers";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const PAGE_SIZE = 1000;

// ============================================================
// EQUIVALENCIAS DE NOMBRES SAP
// ============================================================

const EQUIVALENCIAS_SAP: Record<
  string,
  Record<string, string>
> = {
  "juan.prieto@spartan.cl": {
    "HC JUAN PRIET": "HC JUAN PRIETO",
  },
};

// ============================================================
// EQUIVALENCIAS DE SUPERVISORES
// ============================================================

const EQUIVALENCIAS_SUPERVISORES: Record<string, string> = {
  ADAMM: "ALBERTO DAMM",
  NNORAMBUENA: "NELSON NORAMBUENA",
  PROCO: "PATRICIO ROCO",
  CBORQUEZ: "CLAUDIA BORQUEZ",
  CAVENDANO: "CARLOS AVENDANO",
};

type Ejecutivo = {
  id: string;
  nombre: string | null;
  email: string | null;
  zona: string | null;
  gerencia: string | null;
  supervisor: string | null;
  cargo: string | null;
  activo: boolean;
};

function normalizar(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

function normalizarEmail(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function normalizarSupervisor(value: unknown): string {
  const nombre = normalizar(value);

  return EQUIVALENCIAS_SUPERVISORES[nombre] || nombre;
}

function unicos(values: string[]): string[] {
  return Array.from(
    new Set(values.filter(Boolean))
  );
}

function obtenerNombresSAP(
  ejecutivo: Ejecutivo
): string[] {
  const nombre = String(
    ejecutivo.nombre || ""
  ).trim();

  if (!nombre) {
    return [];
  }

  const email = normalizarEmail(ejecutivo.email);

  const equivalencias =
    EQUIVALENCIAS_SAP[email] || {};

  const equivalente =
    equivalencias[nombre.toUpperCase()];

  return equivalente
    ? [nombre, equivalente]
    : [nombre];
}

// ============================================================
// API SEGUIMIENTO DE PEDIDOS
// ============================================================

export async function GET(req: Request) {
  try {
    const supabase = createRouteHandlerClient({
      cookies,
    });

    // ==========================================================
    // 1. USUARIO AUTENTICADO
    // ==========================================================

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        {
          ok: false,
          error: "Usuario no autenticado",
        },
        { status: 401 }
      );
    }

    const emailUsuario = normalizarEmail(user.email);

    if (!emailUsuario) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "El usuario autenticado no tiene correo",
        },
        { status: 400 }
      );
    }

    // ==========================================================
    // 2. OBTENER EJECUTIVOS ACTIVOS
    // ==========================================================

    const todosEjecutivos: Ejecutivo[] = [];

    let desdeEjecutivos = 0;

    while (true) {
      const {
        data,
        error: ejecutivoError,
      } = await supabase
        .from("ejecutivos")
        .select(`
          id,
          nombre,
          email,
          zona,
          gerencia,
          supervisor,
          cargo,
          activo
        `)
        .eq("activo", true)
        .order("nombre", {
          ascending: true,
        })
        .order("id", {
          ascending: true,
        })
        .range(
          desdeEjecutivos,
          desdeEjecutivos + PAGE_SIZE - 1
        );

      if (ejecutivoError) {
        console.error(
          "Error buscando ejecutivos:",
          ejecutivoError
        );

        return NextResponse.json(
          {
            ok: false,
            error:
              "No se pudo identificar al ejecutivo",
          },
          { status: 500 }
        );
      }

      const bloque = (data || []) as Ejecutivo[];

      todosEjecutivos.push(...bloque);

      if (bloque.length < PAGE_SIZE) {
        break;
      }

      desdeEjecutivos += PAGE_SIZE;
    }

    // ==========================================================
    // 3. IDENTIFICAR REGISTROS PROPIOS
    // ==========================================================

    const registrosPropios =
      todosEjecutivos.filter(
        (e) =>
          normalizarEmail(e.email) === emailUsuario
      );

    if (registrosPropios.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "El usuario no tiene registros activos en ejecutivos.",
        },
        { status: 404 }
      );
    }

    const nombresEjecutivos = unicos(
      registrosPropios.map((e) =>
        String(e.nombre || "").trim()
      )
    );

    if (nombresEjecutivos.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "El ejecutivo no tiene nombre configurado.",
        },
        { status: 400 }
      );
    }

    const nombrePrincipal =
      nombresEjecutivos.find(
        (nombre) =>
          !nombre.toUpperCase().startsWith("HC ")
      ) || nombresEjecutivos[0];

    const zonas = unicos(
      registrosPropios.map((e) =>
        String(e.zona || "").trim()
      )
    );

    const gerencias = unicos(
      registrosPropios.map((e) =>
        String(e.gerencia || "").trim()
      )
    );

    const nombresSAPPropios = unicos(
      registrosPropios.flatMap(obtenerNombresSAP)
    );

    // ==========================================================
    // 4. IDENTIFICAR SUPERVISIÓN DIRECTA
    // ==========================================================

    const nombresSupervisor = new Set(
      nombresEjecutivos
        .map(normalizarSupervisor)
        .filter(Boolean)
    );

    const idsPropios = new Set(
      registrosPropios.map((e) => e.id)
    );

    const ejecutivosSupervisados =
      todosEjecutivos.filter((e) => {
        // Evitar duplicar registros propios.
        if (idsPropios.has(e.id)) {
          return false;
        }

        const supervisor =
          normalizarSupervisor(e.supervisor);

        if (!supervisor) {
          return false;
        }

        return nombresSupervisor.has(supervisor);
      });

    const esSupervisor =
      ejecutivosSupervisados.length > 0;

    // ==========================================================
    // 5. CONSTRUIR LISTA DE EJECUTIVOS AUTORIZADOS
    // ==========================================================

    const registrosAutorizados = [
      ...registrosPropios,
      ...ejecutivosSupervisados,
    ];

    const nombresSAP = unicos(
      registrosAutorizados.flatMap(
        obtenerNombresSAP
      )
    );

    // Lista disponible para el selector del frontend.
    const ejecutivosDisponibles =
      registrosAutorizados
        .filter(
          (e) => obtenerNombresSAP(e).length > 0
        )
        .map((e) => ({
          id: e.id,
          nombre: String(e.nombre || "").trim(),
          zona: e.zona || "",
          gerencia: e.gerencia || "",
          propio: idsPropios.has(e.id),
        }))
        .sort((a, b) => {
          if (a.propio !== b.propio) {
            return a.propio ? -1 : 1;
          }

          return a.nombre.localeCompare(
            b.nombre,
            "es"
          );
        });

    // ==========================================================
    // 6. FILTROS
    // ==========================================================

    const { searchParams } = new URL(req.url);

    const pedido = String(
      searchParams.get("pedido") || ""
    ).trim();

    const oc = String(
      searchParams.get("oc") || ""
    ).trim();

    const cliente = String(
      searchParams.get("cliente") || ""
    ).trim();

    const estado = String(
      searchParams.get("estado") || ""
    ).trim();

    const ejecutivoFiltro = String(
      searchParams.get("ejecutivo") || "TODOS"
    ).trim();

    // ==========================================================
    // 7. VALIDAR FILTRO DE EJECUTIVO
    // ==========================================================

    let nombresConsulta = [...nombresSAP];

    if (
      ejecutivoFiltro.toUpperCase() === "PROPIOS"
    ) {
      nombresConsulta = [...nombresSAPPropios];
    } else if (
      ejecutivoFiltro.toUpperCase() !== "TODOS"
    ) {
      // El filtro recibe el ID del registro autorizado.
      const ejecutivoSeleccionado =
        registrosAutorizados.find(
          (e) => e.id === ejecutivoFiltro
        );

      if (!ejecutivoSeleccionado) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "No tienes autorización para consultar este ejecutivo.",
          },
          { status: 403 }
        );
      }

      nombresConsulta = obtenerNombresSAP(
        ejecutivoSeleccionado
      );
    }

    if (nombresConsulta.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "No existen vendedores autorizados para la consulta.",
        },
        { status: 403 }
      );
    }

    // ==========================================================
    // 8. COLUMNAS SEGUIMIENTO DE PEDIDOS
    // ==========================================================

    const columnas = `
      pedido_docentry,
      linea_num,
      clave_seguimiento,

      empleado_ventas,
      numero_pedido,
      correo,
      fecha,

      estado_sac,
      estado_cobranza,
      estado_bodega,
      estado_detalle,

      folio_gdd,
      folio_fe,
      nro_ot,
      transporte,
      indicador,

      cardcode,
      cardname,
      direccion_despacho,
      oc,

      codigo_articulo,
      descripcion,

      cantidad_pedido,
      kilos_pedido,

      cantidad_entregada,
      cantidad_pendiente_entrega,

      cantidad_facturada,
      cantidad_pendiente_facturar,

      ultima_sincronizacion,
      activo
    `;

    // ==========================================================
    // 9. LEER PEDIDOS POR BLOQUES DE 1000
    // ==========================================================

    const todasLasFilas: any[] = [];

    let desde = 0;

    while (true) {
      let query = supabase
        .from("seguimiento_pedidos")
        .select(columnas)
        .eq("activo", true)
        .in(
          "empleado_ventas",
          nombresConsulta
        )
        .order("fecha", {
          ascending: false,
        })
        .order("numero_pedido", {
          ascending: false,
        })
        .order("linea_num", {
          ascending: true,
        })
        .order("clave_seguimiento", {
          ascending: true,
        });

      // --------------------------------------------------------
      // FILTROS EXISTENTES
      // --------------------------------------------------------

      if (pedido) {
        const numeroPedido = Number(pedido);

        if (Number.isFinite(numeroPedido)) {
          query = query.eq(
            "numero_pedido",
            numeroPedido
          );
        }
      }

      if (oc) {
        query = query.ilike(
          "oc",
          `%${oc}%`
        );
      }

      if (cliente) {
        query = query.ilike(
          "cardname",
          `%${cliente}%`
        );
      }

      if (estado) {
        query = query.eq(
          "estado_detalle",
          estado
        );
      }

      const hasta = desde + PAGE_SIZE - 1;

      const {
        data,
        error,
      } = await query.range(
        desde,
        hasta
      );

      if (error) {
        console.error(
          "Error Supabase seguimiento:",
          error
        );

        return NextResponse.json(
          {
            ok: false,
            error:
              "No se pudo obtener el seguimiento de pedidos",
          },
          { status: 500 }
        );
      }

      const bloque = data || [];

      todasLasFilas.push(...bloque);

      if (bloque.length < PAGE_SIZE) {
        break;
      }

      desde += PAGE_SIZE;
    }

    // ==========================================================
    // 10. RESPUESTA
    // ==========================================================

    return NextResponse.json(
      {
        ok: true,

        usuario: {
          email: emailUsuario,
          nombre: nombrePrincipal,
          zona: zonas.join(" / "),
          gerencia: gerencias.join(" / "),

          rol: esSupervisor
            ? "SUPERVISOR"
            : "EJECUTIVO",

          esSupervisor,

          nombresSAP,

          nombresSAPPropios,

          totalSupervisados:
            ejecutivosSupervisados.length,
        },

        ejecutivosDisponibles,

        ejecutivoSeleccionado:
          ejecutivoFiltro,

        totalLineas: todasLasFilas.length,

        data: todasLasFilas,
      },
      {
        headers: {
          "Cache-Control":
            "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error: any) {
    console.error(
      "Error /api/seguimiento-pedidos:",
      error
    );

    return NextResponse.json(
      {
        ok: false,
        error:
          "Error interno obteniendo seguimiento",
      },
      {
        status: 500,
      }
    );
  }
}
