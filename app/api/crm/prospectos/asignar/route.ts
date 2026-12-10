import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { cookies } from "next/headers";

const APPS_SCRIPT_URL = process.env.CRM_APPS_SCRIPT_URL;

function normEmail(x: unknown) {
  return String(x || "").trim().toLowerCase();
}

export async function POST(req: Request) {
  try {
    if (!APPS_SCRIPT_URL) {
      return NextResponse.json(
        {
          ok: false,
          error: "Falta env CRM_APPS_SCRIPT_URL en Vercel/.env",
        },
        { status: 500 }
      );
    }

    // ==========================================
    // 1. VALIDAR USUARIO AUTENTICADO
    // ==========================================

    const supabase = createRouteHandlerClient({ cookies });

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    const emailUsuario = normEmail(user?.email);

    if (authError || !user || !emailUsuario) {
      return NextResponse.json(
        {
          ok: false,
          error: "Usuario no autenticado",
        },
        { status: 401 }
      );
    }

    if (!emailUsuario.endsWith("@spartan.cl")) {
      return NextResponse.json(
        {
          ok: false,
          error: "Usuario no autorizado",
        },
        { status: 403 }
      );
    }

    const body = await req.json();

    const lead = body?.lead || {};

    const folio = String(
      body?.folio || lead?.folio || ""
    ).trim();

    const asignado_a = normEmail(body?.asignado_a);
    const asignado_por = normEmail(body?.asignado_por);

    if (!folio) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Folio requerido (no viene ni en body.folio ni en body.lead.folio)",
        },
        { status: 400 }
      );
    }

    if (!asignado_a) {
      return NextResponse.json(
        {
          ok: false,
          error: "asignado_a requerido",
        },
        { status: 400 }
      );
    }

    if (!asignado_por) {
      return NextResponse.json(
        {
          ok: false,
          error: "asignado_por requerido",
        },
        { status: 400 }
      );
    }

    if (asignado_por !== emailUsuario) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "El asignador debe coincidir con el usuario autenticado.",
        },
        { status: 403 }
      );
    }

    // ==========================================
    // 2. CREAR PROSPECTO EN CRM_BD
    // ==========================================

    const createPayload = {
      action: "CREATE",

      created_at:
        lead.created_at || new Date().toISOString(),

      folio,

      fuente:
        lead.origen_prospecto || lead.fuente || "BD",

      source_id:
        lead.source_id || lead.lead_key || folio,

      nombre_razon_social:
        lead.nombre_razon_social || "",

      rut: lead.rut || "",

      contacto: lead.contacto || "",

      telefono: lead.telefono || "",

      correo: lead.correo || "",

      direccion: lead.direccion || "",

      rubro: lead.rubro || "",

      monto_proyectado:
        lead.monto_proyectado || "",

      division: lead.division || "",

      etapa_id: lead.etapa_id || "",

      etapa_nombre: lead.etapa_nombre || "",

      fecha_cierre_id:
        lead.fecha_cierre_id || "",

      fecha_cierre_nombre:
        lead.fecha_cierre_nombre || "",

      prob_cierre_id:
        lead.prob_cierre_id || "",

      prob_cierre_nombre:
        lead.prob_cierre_nombre || "",

      origen_prospecto:
        lead.origen_prospecto || "",

      observacion:
        lead.observacion || "",

      ejecutivo_email:
        lead.ejecutivo_email || "",

      estado: "PENDIENTE_ASIGNACION",

      asignado_a: "",

      asignado_por: "",

      asignado_at: "",
    };

    const respCreate = await fetch(APPS_SCRIPT_URL, {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
      },

      cache: "no-store",

      body: JSON.stringify(createPayload),
    });

    const textCreate = await respCreate.text();

    let dataCreate: any;

    try {
      dataCreate = JSON.parse(textCreate);
    } catch {
      dataCreate = {
        ok: false,
        error: "Respuesta no JSON (CREATE)",
        raw: textCreate.slice(0, 300),
      };
    }

    if (!respCreate.ok || dataCreate?.ok !== true) {
      return NextResponse.json(
        {
          ok: false,

          error:
            dataCreate?.error ||
            `Sheets error (CREATE ${respCreate.status})`,

          raw: dataCreate?.raw,

          debug: {
            folio,
            fuente: createPayload.fuente,
          },
        },
        { status: 500 }
      );
    }

    // ==========================================
    // 3. ASIGNAR PROSPECTO AL EJECUTIVO
    // ==========================================

    const respAssign = await fetch(APPS_SCRIPT_URL, {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
      },

      cache: "no-store",

      body: JSON.stringify({
        action: "ASIGNAR",

        folio,

        asignado_a,

        asignado_por,

        // Secreto almacenado exclusivamente
        // en las variables de entorno de Vercel.

        notificacion_token:
          process.env.CRM_NOTIFICACION_SECRET || "",
      }),
    });

    const textAssign = await respAssign.text();

    let dataAssign: any;

    try {
      dataAssign = JSON.parse(textAssign);
    } catch {
      dataAssign = {
        ok: false,
        error: "Respuesta no JSON (ASIGNAR)",
        raw: textAssign.slice(0, 300),
      };
    }

    if (!respAssign.ok || dataAssign?.ok !== true) {
      return NextResponse.json(
        {
          ok: false,

          error:
            dataAssign?.error ||
            `Sheets error (ASIGNAR ${respAssign.status})`,

          raw: dataAssign?.raw,

          debug: {
            folio,
            asignado_a,
            asignado_por,
          },
        },
        { status: 500 }
      );
    }

    // ==========================================
    // 4. RESULTADO DE NOTIFICACIÓN AL EJECUTIVO
    // ==========================================
    //
    // El correo se envía desde Apps Script
    // mediante MailApp.
    //
    // No se utiliza Resend.
    // No se vuelve a enviar el correo desde Vercel.
    // ==========================================

    const notificacion =
      dataAssign.notificacion &&
      typeof dataAssign.notificacion.estado === "string"
        ? dataAssign.notificacion
        : {
            estado: "NO_CONFIRMADA",

            mensaje:
              "La asignación se guardó. Revisa que Apps Script tenga la nueva implementación.",
          };

    console.log(
      "CRM: resultado de notificación",
      {
        folio,
        estado: notificacion.estado,
      }
    );

    // ==========================================
    // 5. RESPUESTA FINAL
    // ==========================================

    return NextResponse.json({
      ok: true,

      duplicated: !!dataCreate?.duplicated,

      notificacion,
    });

  } catch (e: unknown) {

    const msg =
      e instanceof Error
        ? e.message
        : "Error desconocido";

    return NextResponse.json(
      {
        ok: false,
        error: msg,
      },
      { status: 500 }
    );
  }
}