
"use client";

import { useEffect, useState } from "react";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";

type AccesoMantenciones = {
  nombre_vendedor: string;
  url_acceso: string;
};

export default function MantencionesPage() {
  const [supabase] = useState(() =>
    createClientComponentClient()
  );

  const [acceso, setAcceso] =
    useState<AccesoMantenciones | null>(null);

  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true;

    async function cargarAgenda() {
      setCargando(true);
      setError("");
      setAcceso(null);

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError || !user) {
          throw new Error(
            "Debes iniciar sesión para consultar tu agenda."
          );
        }

        if (
          !user.email?.trim().toLowerCase().endsWith("@spartan.cl")
        ) {
          throw new Error("Usuario no autorizado.");
        }

        const { data, error: consultaError } = await supabase
          .from("servicio_mantenciones_accesos")
          .select("nombre_vendedor, url_acceso")
          .eq("usuario_id", user.id)
          .eq("activo", true)
          .maybeSingle();

        if (consultaError) {
          throw new Error(
            "No fue posible consultar tu acceso a Mantenciones."
          );
        }

        if (!data) {
          throw new Error(
            "Tu usuario no tiene una agenda de mantenciones asignada."
          );
        }

        const url = new URL(data.url_acceso);

        if (
          url.origin !== "https://spartan-service.vercel.app" ||
          !/^\/vendedor\/[a-f0-9]+$/i.test(url.pathname) ||
          url.search ||
          url.hash ||
          url.username ||
          url.password
        ) {
          throw new Error(
            "El enlace de tu agenda no es válido."
          );
        }

        if (vigente) {
          setAcceso(data);
        }
      } catch (err) {
        if (vigente) {
          setError(
            err instanceof Error
              ? err.message
              : "Ocurrió un error al cargar la agenda."
          );
        }
      } finally {
        if (vigente) {
          setCargando(false);
        }
      }
    }

    cargarAgenda();

    return () => {
      vigente = false;
    };
  }, [supabase, recarga]);

  return (
    <div className="w-full min-w-0 space-y-5">

      {/* Encabezado */}
      <div>
        <div className="text-xs text-gray-500 mb-2">
          Servicio Técnico / Mantenciones
        </div>

        <h1 className="text-2xl font-bold text-[#1f4ed8]">
          Mantenciones Preventivas
        </h1>

        <p className="text-sm text-gray-500 mt-1">
          Consulta la programación y el seguimiento de las
          mantenciones preventivas de tus clientes.
        </p>
      </div>

      {/* Estado de carga */}
      {cargando && (
        <div className="bg-white border rounded-xl shadow-sm
                        p-12 flex flex-col items-center
                        justify-center gap-4">

          <div className="w-9 h-9 border-4 border-blue-100
                          border-t-[#1f4ed8] rounded-full
                          animate-spin" />

          <p className="text-sm text-gray-500">
            Cargando agenda de mantenciones...
          </p>
        </div>
      )}

      {/* Error o usuario sin acceso */}
      {!cargando && error && (
        <div className="bg-white border rounded-xl
                        shadow-sm p-10 text-center">

          <div className="text-4xl mb-4">🔒</div>

          <h2 className="text-lg font-semibold text-gray-800">
            Agenda no disponible
          </h2>

          <p className="text-sm text-gray-500 mt-2">
            {error}
          </p>

          <p className="text-xs text-gray-400 mt-2">
            Si necesitas acceso, contacta al administrador
            de SpartanOne.
          </p>

          <button
            onClick={() => setRecarga((valor) => valor + 1)}
            className="mt-5 px-4 py-2 rounded-md
                       bg-[#1f4ed8] text-white text-sm
                       hover:bg-[#163bb8] transition"
          >
            Volver a intentar
          </button>
        </div>
      )}

      {/* Agenda del vendedor */}
      {!cargando && acceso && !error && (
        <>
          <div className="bg-white border border-gray-200
                          rounded-xl shadow-sm p-4
                          flex flex-col sm:flex-row
                          sm:items-center justify-between
                          gap-4">

            <div className="flex items-center gap-3">

              <div className="w-11 h-11 rounded-lg
                              bg-blue-50 flex items-center
                              justify-center text-xl">
                📅
              </div>

              <div>
                <p className="text-xs text-gray-500">
                  Agenda individual
                </p>

                <p className="font-semibold text-gray-800">
                  {acceso.nombre_vendedor}
                </p>

                <div className="flex items-center gap-2 mt-1">
                  <span className="w-2 h-2 rounded-full
                                   bg-green-500" />

                  <span className="text-xs text-green-700">
                    Acceso habilitado
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">

              <button
                onClick={() =>
                  setRecarga((valor) => valor + 1)
                }
                className="px-3 py-2 border rounded-md
                           text-sm text-gray-600
                           hover:bg-gray-50 transition"
              >
                ↻ Actualizar
              </button>

              <a
                href={acceso.url_acceso}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-md
                           bg-[#1f4ed8] text-white text-sm
                           font-medium hover:bg-[#163bb8]
                           transition"
              >
                Abrir en otra pestaña ↗
              </a>

            </div>
          </div>

          {/* Plataforma Spartan Service */}
          <div className="bg-white border border-gray-200
                          rounded-xl shadow-sm overflow-hidden">

            <div className="px-4 py-3 border-b
                            bg-gray-50 flex items-center
                            justify-between">

              <span className="text-sm font-semibold
                               text-gray-700">
                🔧 Spartan Service
              </span>

              <span className="text-xs text-gray-500">
                Plataforma de Servicio Técnico
              </span>

            </div>

            <iframe
              key={recarga}
              src={acceso.url_acceso}
              title="Agenda de Mantenciones Preventivas"
              referrerPolicy="no-referrer"
              className="w-full border-0 bg-white"
              style={{
                height: "calc(100dvh - 250px)",
                minHeight: "650px",
              }}
            />

          </div>

          <p className="text-xs text-gray-400 text-center">
            Información proporcionada directamente por
            Spartan Service. Si la agenda no se visualiza,
            utiliza el botón Abrir en otra pestaña.
          </p>
        </>
      )}
    </div>
  );
}
