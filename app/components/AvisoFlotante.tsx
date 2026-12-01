
"use client";

import { useEffect, useState, useRef } from "react";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";
import dayjs from "dayjs";

type Aviso = {
  id: string;
  titulo: string;
  mensaje: string;
  tipo: "info" | "warning" | "success" | "error";
  visible: boolean;
  fecha_inicio: string;
  fecha_fin: string;
};

// ============================================================
// FORMATO SEGURO DEL MENSAJE
// Permite destacar texto mediante **negrita**
// ============================================================

function MensajeAviso({ mensaje }: { mensaje: string }) {
  const partes = mensaje.split(/(\*\*[\s\S]*?\*\*)/g);

  return (
    <>
      {partes.map((parte, index) =>
        parte.startsWith("**") && parte.endsWith("**") ? (
          <strong key={index} className="font-extrabold">
            {parte.slice(2, -2)}
          </strong>
        ) : (
          <span key={index}>{parte}</span>
        )
      )}
    </>
  );
}

export default function AvisoFlotante() {
  const [supabase] = useState(() =>
    createClientComponentClient()
  );

  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [cerrados, setCerrados] = useState<string[]>([]);

  const botonConfirmar = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  // ============================================================
  // 1. CARGAR AVISOS VIGENTES
  // ============================================================

  useEffect(() => {
    let activo = true;

    async function cargarAvisos() {
      const today = dayjs().format("YYYY-MM-DD");

      const { data, error } = await supabase
        .from("avisos")
        .select(
          "id, titulo, mensaje, tipo, visible, fecha_inicio, fecha_fin"
        )
        .eq("visible", true)
        .lte("fecha_inicio", today)
        .gte("fecha_fin", today)
        .order("fecha_inicio", { ascending: false });

      if (error) {
        console.error(
          "Error cargando avisos:",
          error.message
        );
        return;
      }

      if (activo) {
        setAvisos(data || []);
      }
    }

    cargarAvisos();

    // Revisar nuevos avisos cada minuto.
    const intervalo = window.setInterval(
      cargarAvisos,
      60000
    );

    return () => {
      activo = false;
      window.clearInterval(intervalo);
    };
  }, [supabase]);

  // ============================================================
  // 2. CLASIFICAR AVISOS
  // ============================================================

  const avisosPendientes = avisos.filter(
    (a) => !cerrados.includes(a.id)
  );

  const avisosCriticos = avisosPendientes
    .filter(
      (a) =>
        a.tipo === "error" ||
        a.tipo === "warning"
    )
    .sort(
      (a, b) =>
        Number(b.tipo === "error") -
        Number(a.tipo === "error")
    );

  const avisosNormales = avisosPendientes.filter(
    (a) =>
      a.tipo === "info" ||
      a.tipo === "success"
  );

  const avisoCritico = avisosCriticos[0];

  const idCritico = avisoCritico?.id;

  // ============================================================
  // 3. BLOQUEAR INTERACCIÓN DETRÁS DEL AVISO
  // ============================================================

  useEffect(() => {
    if (!idCritico) return;

    const overflowAnterior =
      document.body.style.overflow;

    const focoAnterior =
      document.activeElement as HTMLElement | null;

    document.body.style.overflow = "hidden";

    botonConfirmar.current?.focus();

    function controlarTeclado(event: KeyboardEvent) {
      if (event.key === "Tab") {
        event.preventDefault();
        botonConfirmar.current?.focus();
      }

      if (event.key === "Escape") {
        event.preventDefault();
      }
    }

    function controlarFoco(event: FocusEvent) {
      if (
        modalRef.current &&
        !modalRef.current.contains(
          event.target as Node
        )
      ) {
        botonConfirmar.current?.focus();
      }
    }

    document.addEventListener(
      "keydown",
      controlarTeclado
    );

    document.addEventListener(
      "focusin",
      controlarFoco
    );

    return () => {
      document.body.style.overflow =
        overflowAnterior;

      document.removeEventListener(
        "keydown",
        controlarTeclado
      );

      document.removeEventListener(
        "focusin",
        controlarFoco
      );

      focoAnterior?.focus();
    };
  }, [idCritico]);

  // ============================================================
  // 4. CONFIRMAR O CERRAR AVISO
  // ============================================================

  function cerrarAviso(id: string) {
    setCerrados((prev) =>
      prev.includes(id)
        ? prev
        : [...prev, id]
    );
  }

  const colores = {
    info: "bg-blue-100 border-blue-400 text-blue-800",
    success:
      "bg-green-100 border-green-400 text-green-800",
  };

  if (avisosPendientes.length === 0) {
    return null;
  }

  const esError =
    avisoCritico?.tipo === "error";

  return (
    <>
      {/* ======================================================
          AVISO CRÍTICO CENTRAL
      ====================================================== */}

      {avisoCritico && (
        <div
          className="
            fixed inset-0 z-[9999]
            flex items-center justify-center
            bg-black/70 backdrop-blur-sm
            p-4 print:hidden
          "
        >
          <div
            ref={modalRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="aviso-titulo"
            aria-describedby="aviso-mensaje"
            className={`
              w-full max-w-3xl
              max-h-[90vh] overflow-y-auto
              bg-white rounded-2xl
              shadow-2xl border-4
              ${
                esError
                  ? "border-red-600"
                  : "border-amber-500"
              }
            `}
          >
            {/* ENCABEZADO */}

            <div
              className={`
                px-6 py-7 text-center
                ${
                  esError
                    ? "bg-red-700 text-white"
                    : "bg-amber-400 text-amber-950"
                }
              `}
            >
              <div
                className="text-5xl mb-3"
                aria-hidden="true"
              >
                ⚠
              </div>

              <p className="text-2xl sm:text-3xl font-extrabold tracking-wide">
                AVISO IMPORTANTE
              </p>

              <p className="text-sm font-semibold tracking-widest mt-2">
                SPARTAN ONE
              </p>
            </div>

            {/* CONTENIDO */}

            <div className="px-6 py-8 sm:px-12 sm:py-10 text-center">
              <h2
                id="aviso-titulo"
                className={`
                  text-3xl sm:text-4xl
                  font-extrabold uppercase
                  mb-6 break-words
                  ${
                    esError
                      ? "text-red-700"
                      : "text-amber-800"
                  }
                `}
              >
                {avisoCritico.titulo}
              </h2>

              <div
                id="aviso-mensaje"
                className="
                  text-xl sm:text-2xl
                  font-semibold
                  leading-relaxed
                  text-gray-800
                  whitespace-pre-wrap
                  break-words
                  mb-8
                "
              >
                <MensajeAviso
                  mensaje={avisoCritico.mensaje}
                />
              </div>

              {/* VIGENCIA */}

              <div className="border-t border-gray-200 pt-5 mb-6">
                <p className="text-sm text-gray-500">
                  Aviso vigente hasta el{" "}
                  {dayjs(
                    avisoCritico.fecha_fin
                  ).format("DD/MM/YYYY")}
                </p>
              </div>

              {/* CONFIRMACIÓN OBLIGATORIA */}

              <button
                ref={botonConfirmar}
                type="button"
                onClick={() =>
                  cerrarAviso(avisoCritico.id)
                }
                className={`
                  w-full py-5 px-6
                  rounded-xl
                  text-lg sm:text-xl
                  font-bold text-white
                  shadow-lg transition
                  focus:outline-none
                  focus:ring-4
                  ${
                    esError
                      ? "bg-red-700 hover:bg-red-800 focus:ring-red-300"
                      : "bg-amber-700 hover:bg-amber-800 focus:ring-amber-300"
                  }
                `}
              >
                ENTENDIDO — HE LEÍDO EL AVISO
              </button>

              {avisosCriticos.length > 1 && (
                <p className="text-sm text-gray-500 mt-4">
                  Tienes{" "}
                  {avisosCriticos.length - 1}{" "}
                  avisos importantes adicionales.
                </p>
              )}

              <p className="text-xs text-gray-400 mt-5">
                Comunicado interno · SpartanOne
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================
          AVISOS INFORMATIVOS NORMALES
      ====================================================== */}

      {!avisoCritico && (
        <div
          className="
            fixed bottom-6 right-4 sm:right-6
            left-4 sm:left-auto
            space-y-3 z-50
            max-h-[75vh] overflow-y-auto
            print:hidden
          "
        >
          {avisosNormales.map((aviso) => (
            <div
              key={aviso.id}
              role="status"
              className={`
                w-full sm:w-[420px]
                border rounded-xl
                shadow-lg p-5
                ${
                  aviso.tipo === "success"
                    ? colores.success
                    : colores.info
                }
              `}
            >
              <div className="flex justify-between items-start gap-3">
                <div className="min-w-0">
                  <h3 className="font-bold text-xl mb-2 break-words">
                    {aviso.titulo}
                  </h3>

                  <div className="text-base leading-relaxed whitespace-pre-wrap break-words">
                    <MensajeAviso
                      mensaje={aviso.mensaje}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  aria-label="Cerrar aviso"
                  onClick={() =>
                    cerrarAviso(aviso.id)
                  }
                  className="
                    text-gray-500
                    hover:text-gray-800
                    font-bold text-lg
                  "
                >
                  ✖
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
