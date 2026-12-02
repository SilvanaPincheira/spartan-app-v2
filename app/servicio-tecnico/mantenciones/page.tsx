
"use client";

import { useEffect, useState } from "react";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";

export default function MantencionesPage() {
  const [supabase] = useState(() =>
    createClientComponentClient()
  );

  const [urlAgenda, setUrlAgenda] = useState("");
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    let vigente = true;

    async function cargarAgenda() {
      setCargando(true);
      setError("");
      setUrlAgenda("");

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
          .select("url_acceso")
          .eq("usuario_id", user.id)
          .eq("activo", true)
          .maybeSingle();

        if (consultaError) {
          throw new Error(
            "No fue posible consultar tu agenda."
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
          setUrlAgenda(url.href);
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

  return (
    <div className="-m-6 min-w-0">

      <iframe
        src={urlAgenda}
        title="Mantenciones"
        referrerPolicy="no-referrer"
        className="block w-full border-0 bg-white
                   h-[calc(100dvh-56px)] md:h-[100dvh]"
      />

    </div>
  );
}
