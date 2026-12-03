
"use client";

import { useEffect, useState } from "react";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";

type Agenda = {
  usuario_id: string;
  nombre_vendedor: string;
};

export default function MantencionesPage() {
  const [supabase] = useState(() =>
    createClientComponentClient()
  );

  const [agendas, setAgendas] = useState<Agenda[]>([]);
  const [seleccionado, setSeleccionado] = useState("");
  const [accesoGlobal, setAccesoGlobal] = useState(false);

  const [urlAgenda, setUrlAgenda] = useState("");
  const [cargando, setCargando] = useState(true);
  const [cargandoAgenda, setCargandoAgenda] = useState(false);
  const [error, setError] = useState("");
  const [errorAgenda, setErrorAgenda] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [recargaAgenda, setRecargaAgenda] = useState(0);

  // ==========================================
  // VALIDAR USUARIO Y PERMISOS
  // ==========================================

  useEffect(() => {
    let vigente = true;

    async function cargarPermisos() {
      setCargando(true);
      setError("");
      setErrorAgenda("");
      setUrlAgenda("");
      setAgendas([]);
      setSeleccionado("");
      setAccesoGlobal(false);

      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();

        if (authError || !user) {
          throw new Error(
            "Debes iniciar sesión para consultar las mantenciones."
          );
        }

        if (
          !user.email?.trim().toLowerCase().endsWith("@spartan.cl")
        ) {
          throw new Error("Usuario no autorizado.");
        }

        // Consultar permiso GLOBAL

        const {
          data: permiso,
          error: permisoError,
        } = await supabase
          .from("servicio_tecnico_permisos")
          .select("tipo_acceso")
          .eq("usuario_id", user.id)
          .eq("tipo_acceso", "GLOBAL")
          .eq("activo", true)
          .maybeSingle();

        if (permisoError) {
          throw new Error(
            "No fue posible verificar tus permisos."
          );
        }

        const esGlobal = Boolean(permiso);

        // Consultar agendas autorizadas por RLS

        let consulta = supabase
          .from("servicio_mantenciones_accesos")
          .select("usuario_id, nombre_vendedor")
          .eq("activo", true);

        if (!esGlobal) {
          consulta = consulta.eq("usuario_id", user.id);
        }

        const {
          data,
          error: consultaError,
        } = await consulta.order("nombre_vendedor", {
          ascending: true,
        });

        if (consultaError) {
          throw new Error(
            "No fue posible consultar las agendas disponibles."
          );
        }

        if (!data || data.length === 0) {
          throw new Error(
            "Tu usuario no tiene agendas de mantenciones disponibles."
          );
        }

        if (vigente) {
          setAccesoGlobal(esGlobal);
          setAgendas(data);

          // Ejecutivos: ingreso directo.
          // Gerencia: seleccionar un ejecutivo.

          if (!esGlobal) {
            setSeleccionado(data[0].usuario_id);
          }
        }
      } catch (err) {
        if (vigente) {
          setError(
            err instanceof Error
              ? err.message
              : "Ocurrió un error al consultar los permisos."
          );
        }
      } finally {
        if (vigente) {
          setCargando(false);
        }
      }
    }

    cargarPermisos();

    return () => {
      vigente = false;
    };
  }, [supabase, recarga]);

  // ==========================================
  // CARGAR AGENDA SELECCIONADA
  // ==========================================

  useEffect(() => {
    let vigente = true;

    setUrlAgenda("");
    setErrorAgenda("");

    if (!seleccionado || cargando) {
      setCargandoAgenda(false);
      return;
    }

    async function cargarAgenda() {
      setCargandoAgenda(true);

      try {
        const {
          data,
          error: consultaError,
        } = await supabase
          .from("servicio_mantenciones_accesos")
          .select("url_acceso")
          .eq("usuario_id", seleccionado)
          .eq("activo", true)
          .maybeSingle();

        if (consultaError || !data) {
          throw new Error(
            "No tienes acceso a esta agenda o ya no está disponible."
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
            "El enlace de la agenda no es válido."
          );
        }

        if (vigente) {
          setUrlAgenda(url.href);
        }
      } catch (err) {
        if (vigente) {
          setErrorAgenda(
            err instanceof Error
              ? err.message
              : "Ocurrió un error al cargar la agenda."
          );
        }
      } finally {
        if (vigente) {
          setCargandoAgenda(false);
        }
      }
    }

    cargarAgenda();

    return () => {
      vigente = false;
    };
  }, [
    supabase,
    seleccionado,
    cargando,
    recargaAgenda,
  ]);

  // ==========================================
  // CARGA INICIAL
  // ==========================================

  if (cargando) {
    return (
      <div className="flex flex-col items-center justify-center
                      min-h-[70vh] gap-4">

        <div className="w-9 h-9 border-4 border-blue-100
                        border-t-[#1f4ed8] rounded-full
                        animate-spin" />

        <p className="text-sm text-gray-500">
          Cargando mantenciones...
        </p>

      </div>
    );
  }

  // ==========================================
  // ERROR DE ACCESO
  // ==========================================

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center
                      min-h-[70vh] text-center p-6">

        <div className="text-4xl mb-4">🔒</div>

        <h2 className="text-lg font-semibold text-gray-800">
          Agenda no disponible
        </h2>

        <p className="text-sm text-gray-500 mt-2">
          {error}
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
    );
  }

  // ==========================================
  // INTERFAZ PRINCIPAL
  // ==========================================

  return (
    <div
      className="-m-6 min-w-0 flex flex-col
                 h-[calc(100dvh-56px)] md:h-[100dvh]"
    >

      {/* Selector exclusivo para acceso GLOBAL */}

      {accesoGlobal && (
        <div className="shrink-0 bg-white border-b
                        border-gray-200 px-5 py-4">

          <div className="flex flex-wrap items-center
                          justify-between gap-4">

            <div>
              <h1 className="text-lg font-bold text-[#2B6CFF]">
                🔧 Gestión de Mantenciones
              </h1>

              <p className="text-xs text-gray-500 mt-1">
                Consulta las agendas de los ejecutivos.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">

              <div className="flex flex-col gap-1">

                <label
                  htmlFor="ejecutivo-mantenciones"
                  className="text-xs font-medium text-gray-600"
                >
                  Seleccionar ejecutivo
                </label>

                <select
                  id="ejecutivo-mantenciones"
                  value={seleccionado}
                  onChange={(e) => {
                    setUrlAgenda("");
                    setErrorAgenda("");
                    setCargandoAgenda(Boolean(e.target.value));
                    setSeleccionado(e.target.value);
                  }}
                  className="w-full sm:min-w-[280px]
                             border border-gray-300
                             rounded-lg px-3 py-2
                             text-sm bg-white text-gray-700
                             focus:outline-none
                             focus:ring-2 focus:ring-blue-400"
                >

                  <option value="">
                    Seleccione un ejecutivo
                  </option>

                  {agendas.map((agenda) => (
                    <option
                      key={agenda.usuario_id}
                      value={agenda.usuario_id}
                    >
                      {agenda.nombre_vendedor}
                    </option>
                  ))}

                </select>

              </div>

              <div className="bg-blue-50 border border-blue-100
                              rounded-lg px-4 py-2 text-center">

                <div className="text-xl font-bold text-[#2B6CFF]">
                  {agendas.length}
                </div>

                <div className="text-xs text-gray-500">
                  Ejecutivos
                </div>

              </div>

            </div>

          </div>

        </div>
      )}

      {/* Pantalla inicial para usuarios globales */}

      {!seleccionado && (
        <div className="flex-1 flex flex-col items-center
                        justify-center bg-zinc-50 p-6 text-center">

          <div className="text-5xl mb-4">📅</div>

          <h2 className="text-lg font-semibold text-[#2B6CFF]">
            Agenda de Mantenciones
          </h2>

          <p className="text-sm text-gray-500 mt-2">
            Selecciona un ejecutivo para visualizar su agenda.
          </p>

        </div>
      )}

      {/* Cargando agenda */}

      {seleccionado && cargandoAgenda && (
        <div className="flex-1 flex flex-col items-center
                        justify-center gap-4">

          <div className="w-9 h-9 border-4 border-blue-100
                          border-t-[#1f4ed8] rounded-full
                          animate-spin" />

          <p className="text-sm text-gray-500">
            Cargando agenda del ejecutivo...
          </p>

        </div>
      )}

      {/* Error al consultar agenda */}

      {seleccionado && !cargandoAgenda && errorAgenda && (
        <div className="flex-1 flex flex-col items-center
                        justify-center text-center p-6">

          <div className="text-4xl mb-4">🔒</div>

          <h2 className="text-lg font-semibold text-gray-800">
            Agenda no disponible
          </h2>

          <p className="text-sm text-gray-500 mt-2">
            {errorAgenda}
          </p>

          <button
            onClick={() =>
              setRecargaAgenda((valor) => valor + 1)
            }
            className="mt-5 px-4 py-2 rounded-md
                       bg-[#1f4ed8] text-white text-sm
                       hover:bg-[#163bb8] transition"
          >
            Volver a intentar
          </button>

        </div>
      )}

      {/* Agenda integrada Spartan Service */}

      {seleccionado &&
        !cargandoAgenda &&
        !errorAgenda &&
        urlAgenda && (

          <iframe
            key={seleccionado}
            src={urlAgenda}
            title="Mantenciones"
            referrerPolicy="no-referrer"
            className="block flex-1 min-h-0 w-full
                       border-0 bg-white"
          />

      )}

    </div>
  );
}
