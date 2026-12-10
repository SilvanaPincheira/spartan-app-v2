import { NextResponse } from "next/server";
import { createRouteHandlerClient } from "@supabase/auth-helpers-nextjs";
import { cookies } from "next/headers";
import { Resend } from "resend";

const APPS_SCRIPT_URL = process.env.CRM_APPS_SCRIPT_URL;

// Solo estas jefaturas reciben correos de asignación.
// Esta lista no modifica los permisos del CRM.
const JEFATURAS_NOTIFICACION: Record<string, string> = {
  "claudia.borquez@spartan.cl": "Claudia Bórquez",
  "alberto.damm@spartan.cl": "Alberto Damm",
  "ives.camousseight@spartan.cl": "Ives Camousseight",
  "nelson.norambuena@spartan.cl": "Nelson Norambuena",
  "hernan.lopez@spartan.cl": "Hernán López",
  "patricio.roco@spartan.cl": "Patricio Roco",
  "jorge.beltran@spartan.cl": "Jorge Beltrán",
};

function normEmail(x: unknown) {
  return String(x || "").trim().toLowerCase();
}

function escapeHtml(x: unknown) {
  return String(x ?? "").replace(/[&<>"']/g, (ch) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[ch];
  });
}

function dato(x: unknown) {
  return escapeHtml(String(x ?? "").trim() || "No informado");
}

// Opcional: URL pública oficial de SpartanOne, configurada en Vercel.
function enlaceCRM(): string {
  try {
    const base = process.env.SPARTANONE_URL;
    if (!base) return "";
    const url = new URL(base);
    if (url.protocol !== "https:" || url.username || url.password) {
      return "";
    }
    return new URL("/crm/gestionprospeccion/bandeja/asignados", url).href;
  } catch {
    return "";
  }
}

async function notificarAsignacion(
  destinatario: string,
  nombre: string,
  folio: string,
  asignadoPor: string,
  prospecto: Record<string, unknown>
) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new Error("Falta RESEND_API_KEY en Vercel.");
  }

  const resend = new Resend(apiKey);
  const enlace = enlaceCRM();

  const html = `
    <div style="background:#f1f5f9;padding:24px;font-family:Arial,sans-serif;color:#17243b">
      <div style="max-width:620px;margin:auto;background:white;border:1px solid #dce4ef;border-radius:12px;overflow:hidden">
        <div style="background:#1f4ed8;color:white;padding:26px">
          <div style="font-size:14px;font-weight:bold">SPARTAN ONE · CRM</div>
          <h1 style="font-size:25px;margin:12px 0 0">Nuevo prospecto asignado</h1>
        </div>
        <div style="padding:26px;line-height:1.6">
          <p>Hola, <strong>${escapeHtml(nombre)}</strong>:</p>
          <p>Se te ha asignado un nuevo prospecto comercial en SpartanOne. Por favor, revisa el registro y coordina su gestión.</p>
          <table style="border-collapse:collapse;width:100%;font-size:15px">
            <tr><td style="padding:10px;border-bottom:1px solid #dce4ef"><strong>Folio</strong></td><td style="padding:10px;border-bottom:1px solid #dce4ef">${dato(folio)}</td></tr>
            <tr><td style="padding:10px;border-bottom:1px solid #dce4ef"><strong>Cliente / Prospecto</strong></td><td style="padding:10px;border-bottom:1px solid #dce4ef">${dato(prospecto.nombre_razon_social)}</td></tr>
            <tr><td style="padding:10px;border-bottom:1px solid #dce4ef"><strong>División</strong></td><td style="padding:10px;border-bottom:1px solid #dce4ef">${dato(prospecto.division)}</td></tr>
            <tr><td style="padding:10px;border-bottom:1px solid #dce4ef"><strong>Origen</strong></td><td style="padding:10px;border-bottom:1px solid #dce4ef">${dato(prospecto.origen_prospecto || prospecto.fuente)}</td></tr>
            <tr><td style="padding:10px;border-bottom:1px solid #dce4ef"><strong>Asignado por</strong></td><td style="padding:10px;border-bottom:1px solid #dce4ef">${dato(asignadoPor)}</td></tr>
            <tr><td style="padding:10px"><strong>Estado</strong></td><td style="padding:10px;color:#15803d;font-weight:bold">ASIGNADO</td></tr>
          </table>
          <p style="background:#eff6ff;padding:14px;border-radius:8px">
            Ingresa a CRM → Gestión de Prospección → Mis asignados.
          </p>
          ${enlace ? `<p><a href="${escapeHtml(enlace)}" style="display:inline-block;background:#1f4ed8;color:white;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Ver prospectos asignados</a></p>` : ""}
        </div>
        <div style="background:#f8fafc;padding:16px 26px;font-size:12px;color:#64748b">
          Notificación automática de SpartanOne. No responder a este correo.
        </div>
      </div>
    </div>
  `;

  const response = await resend.emails.send({
    from: "SpartanOne CRM <no-reply@spartan.cl>",
    to: [destinatario],
    subject: `Nuevo prospecto asignado | CRM SpartanOne | ${folio.replace(/[\r\n]/g, " ").slice(0, 120)}`,
    html,
  });

  if (response.error) {
    throw new Error(response.error.message || "Resend rechazó el correo.");
  }

  if (!response.data?.id) {
    throw new Error("Resend no confirmó el envío del correo.");
  }

  return response.data.id;
}

export async function POST(req: Request) {
  try {
    if (!APPS_SCRIPT_URL) {
      return NextResponse.json(
        { ok: false, error: "Falta env CRM_APPS_SCRIPT_URL en Vercel/.env" },
        { status: 500 }
      );
    }

    // Confirmar sesión antes de permitir una asignación con correo.
    const supabase = createRouteHandlerClient({ cookies });
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    const emailUsuario = normEmail(user?.email);

    if (authError || !user || !emailUsuario) {
      return NextResponse.json(
        { ok: false, error: "Usuario no autenticado" },
        { status: 401 }
      );
    }

    if (!emailUsuario.endsWith("@spartan.cl")) {
      return NextResponse.json(
        { ok: false, error: "Usuario no autorizado" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const lead = body?.lead || {};

    // El folio puede venir del body o del lead.
    const folio = String(body?.folio || lead?.folio || "").trim();
    const asignado_a = normEmail(body?.asignado_a);
    const asignado_por = normEmail(body?.asignado_por);

    if (!folio) {
      return NextResponse.json(
        { ok: false, error: "Folio requerido (no viene ni en body.folio ni en body.lead.folio)" },
        { status: 400 }
      );
    }

    if (!asignado_a) {
      return NextResponse.json(
        { ok: false, error: "asignado_a requerido" },
        { status: 400 }
      );
    }

    if (!asignado_por) {
      return NextResponse.json(
        { ok: false, error: "asignado_por requerido" },
        { status: 400 }
      );
    }

    if (asignado_por !== emailUsuario) {
      return NextResponse.json(
        { ok: false, error: "El asignador debe coincidir con el usuario autenticado." },
        { status: 403 }
      );
    }

    // 1. CREATE en CRM_BD (si existe, Apps Script devuelve duplicated=true).
    const createPayload = {
      action: "CREATE",

      created_at: lead.created_at || new Date().toISOString(),
      folio,

      fuente: lead.origen_prospecto || lead.fuente || "BD",
      source_id: lead.source_id || lead.lead_key || folio,

      nombre_razon_social: lead.nombre_razon_social || "",
      rut: lead.rut || "",
      contacto: lead.contacto || "",
      telefono: lead.telefono || "",
      correo: lead.correo || "",
      direccion: lead.direccion || "",
      rubro: lead.rubro || "",
      monto_proyectado: lead.monto_proyectado || "",

      division: lead.division || "",

      etapa_id: lead.etapa_id || "",
      etapa_nombre: lead.etapa_nombre || "",

      fecha_cierre_id: lead.fecha_cierre_id || "",
      fecha_cierre_nombre: lead.fecha_cierre_nombre || "",

      prob_cierre_id: lead.prob_cierre_id || "",
      prob_cierre_nombre: lead.prob_cierre_nombre || "",

      origen_prospecto: lead.origen_prospecto || "",
      observacion: lead.observacion || "",
      ejecutivo_email: lead.ejecutivo_email || "",

      estado: "PENDIENTE_ASIGNACION",
      asignado_a: "",
      asignado_por: "",
      asignado_at: "",
    };

    const respCreate = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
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
          error: dataCreate?.error || `Sheets error (CREATE ${respCreate.status})`,
          raw: dataCreate?.raw,
          debug: { folio, fuente: createPayload.fuente },
        },
        { status: 500 }
      );
    }

    // 2. ASIGNAR. Se conserva el proceso original.
    const respAssign = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        action: "ASIGNAR",
        folio,
        asignado_a,
        asignado_por,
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
          error: dataAssign?.error || `Sheets error (ASIGNAR ${respAssign.status})`,
          raw: dataAssign?.raw,
          debug: { folio, asignado_a, asignado_por },
        },
        { status: 500 }
      );
    }

    // 3. Notificar únicamente después de la confirmación de Sheets.
    const nombreJefatura = Object.prototype.hasOwnProperty.call(
      JEFATURAS_NOTIFICACION,
      asignado_a
    ) ? JEFATURAS_NOTIFICACION[asignado_a] : "";

    let notificacion: {
      estado: string;
      id?: string;
      mensaje?: string;
    } = { estado: "NO_APLICA" };

    if (nombreJefatura) {
      if (
        normEmail(dataAssign.after?.asignado_a) !== asignado_a ||
        normEmail(dataAssign.after?.asignado_por) !== asignado_por ||
        dataAssign.after?.estado !== "ASIGNADO" ||
        typeof dataAssign.cambio_asignacion !== "boolean" ||
        dataAssign.prospecto?.folio !== folio
      ) {
        notificacion = {
          estado: "NO_CONFIRMADA",
          mensaje: "La asignación respondió OK, pero no se pudo validar el evento de correo. Revisa la implementación de Apps Script.",
        };
        console.error("CRM: no se pudo confirmar evento de notificación", { folio });
      } else if (!dataAssign.cambio_asignacion) {
        notificacion = { estado: "YA_ASIGNADO" };
      } else {
        try {
          const id = await notificarAsignacion(
            asignado_a,
            nombreJefatura,
            folio,
            asignado_por,
            dataAssign.prospecto
          );

          notificacion = { estado: "ENVIADA", id };
          console.log("CRM: notificación aceptada por Resend", { folio, id });
        } catch (error: unknown) {
          // El prospecto ya está asignado: no revertir ni devolver error de guardado.
          console.error("CRM: error enviando notificación", {
            folio,
            error: error instanceof Error ? error.message : String(error),
          });

          notificacion = {
            estado: "FALLIDA",
            mensaje: "El prospecto se asignó, pero no se pudo enviar el correo. Revisa los logs y Resend.",
          };
        }
      }
    }

    // Mantener la respuesta anterior y añadir el resultado de la notificación.
    return NextResponse.json({
      ok: true,
      duplicated: !!dataCreate?.duplicated,
      notificacion,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
