"use client";

import "./globals.css";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect, useMemo } from "react";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";
import AvisoFlotante from "@/app/components/AvisoFlotante";
import BadgePreciosVencidos from "@/app/components/BadgePreciosVencidos";


// 🧩 Importa los módulos de modo offline
import { useOfflineSync } from "@/lib/hooks/useOfflineSync";
import { dbGetAll } from "@/lib/offline/db";

function normalizeEmail(s: string) {
  return (s || "").trim().toLowerCase();
}

// Acceso a Reportería de Evaluaciones
const EMAIL_GERENCIA_EVALUACIONES = "jorge.beltran@spartan.cl";

type MenuItem = {
  name: string;
  href?: string;
  icon: string;
  children?: {
    name: string;
    href: string;
  }[];
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [session, setSession] = useState<any>(null);
  const [perfil, setPerfil] = useState<any>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [usuarioMantenciones, setUsuarioMantenciones] = useState<string | null>(null);
  const [servicioAbierto, setServicioAbierto] = useState(false);
  const usuarioId = session?.user?.id as string | undefined;
  const tieneMantenciones = !!usuarioId && usuarioMantenciones === usuarioId;

  useEffect(() => {
    let vigente = true;
    setUsuarioMantenciones(null);
    if (usuarioId) {
      const supabase = createClientComponentClient();
      async function consultarAcceso() {
        const { data, error } = await supabase
          .from("servicio_mantenciones_accesos")
          .select("id")
          .eq("usuario_id", usuarioId!)
          .eq("activo", true)
          .maybeSingle();
        if (vigente && !error && data) setUsuarioMantenciones(usuarioId!);
      }
      void consultarAcceso();
    }
    return () => { vigente = false; };
  }, [usuarioId, pathname]);

  useEffect(() => {
    if (pathname.startsWith("/servicio-tecnico/")) setServicioAbierto(true);
  }, [pathname]);

  // 🟢 Activa el modo offline apenas carga la app
  useOfflineSync();

  useEffect(() => {
    dbGetAll().then(() => console.log("🟢 IndexedDB inicializada (spartan_offline_db)"));
  }, []);

  // 🔹 Cargar sesión y perfil desde Supabase
  useEffect(() => {
    const supabase = createClientComponentClient();
  
    async function cargarDatos() {
      const { data } = await supabase.auth.getSession();
      const session = data.session;
  
      // 🔐 Validación identidad SpartanOne
      const email = session?.user?.email?.toLowerCase() || "";
      if (email && !email.endsWith("@spartan.cl")) {
        console.warn("🚫 Sesión no Spartan detectada:", email);
        await supabase.auth.signOut({ scope: "global" });
        window.location.href = "/login";
        return;
      }
  
      setSession(session);
  
      if (session?.user) {
        const { data: perfilData } = await supabase
          .from("profiles")
          .select("role, department, display_name, email")
          .eq("id", session.user.id)
          .single();
  
        if (perfilData) setPerfil(perfilData);
      }
    }
  
    cargarDatos();
  }, []);
  

  const loggedEmail = useMemo(
    () => normalizeEmail(perfil?.email || session?.user?.email || ""),
    [perfil, session]
  );

  // 🔹 Recalcular menú cuando el perfil esté listo
  useEffect(() => {
    const baseMenu: MenuItem[] = [
      { name: "CRM", href: "/crm", icon: "📈" },
      { name: "Gestión de Comodatos", href: "/comodatos", icon: "🧪" },
      { name: "Gestión de Ventas", href: "/ventas", icon: "📈" },
      { 
        name: "Nuevo Cliente", 
        href: "/ventas/nuevo-cliente", 
        icon: "👤" 
      },
    
      {
        name: "Precios por vencer",
        href: "/comercial/precios-especiales/vencimientos",
        icon: "⏰",
      },
    
      {
        
          name: "Logística",
          icon: "🚚",
          children: [
            {
              name: "Seguimiento de Pedidos",
              href: "/ventas/seguimiento-pedidos",
            },
          ],
        
      },
      { name: "Inventario", href: "/inventario", icon: "📦" },
      { name: "Promociones", href: "/promociones", icon: "🎯" },
      { name: "KPI", href: "/kpi", icon: "📊" },
      { name: "Metas", href: "/metas", icon: "🎯" },
      { name: "Facturas y NC", href: "/facturas-nc", icon: "🧾" },
      { name: "Comisiones", href: "/comisiones", icon: "💰" },
      { name: "Herramientas", href: "/herramientas", icon: "🧰" },
    ];

    if (tieneMantenciones) {
      const posicion = baseMenu.findIndex((item) => item.href === "/inventario");
      baseMenu.splice(posicion + 1, 0, {
        name: "Servicio Técnico",
        icon: "🔧",
        children: [
          { name: "Mantenciones", href: "/servicio-tecnico/mantenciones" },
        ],
      });
    }

    if (
      perfil?.role === "gerencia" ||
      perfil?.department?.startsWith("gerencia_")
    ) {
      baseMenu.push({
        name: "Gerencia",
        href: "/gerencia",
        icon: "🏢",
      });
    
      baseMenu.push({
        name: "Tablero de Control",
        href: "/tablero-control",
        icon: "📊",
      });
    }
    
    if (loggedEmail === EMAIL_GERENCIA_EVALUACIONES) {
      baseMenu.push({
        name: "Reportería de Evaluaciones",
        href: "/reporteria-evaluaciones",
        icon: "📋",
      });
    }
    
    setMenuItems(baseMenu);
    
    }, [perfil, loggedEmail, tieneMantenciones]);

  async function handleLogout() {
    const supabase = createClientComponentClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  function isActive(href: string) {
    return pathname === href || pathname.startsWith(href + "/");
  }

  return (
    <html lang="es">
      <body className="flex min-h-screen bg-gray-50 text-zinc-900">
        {/* ==== Sidebar fijo (PC) ==== */}
        <aside className="hidden md:flex w-64 bg-white border-r shadow-sm flex-col print:hidden">
          <div className="px-4 py-6 border-b">
            <h1 className="text-xl font-bold text-[#1f4ed8]">Panel Spartan</h1>
            {perfil && (
              <p className="text-xs text-gray-500 mt-1">
                👤 {perfil.display_name || perfil.email}
                <br />
                <span className="capitalize text-gray-400">
                  {perfil.role} · {perfil.department?.replace("gerencia_", "").toUpperCase()}
                </span>
              </p>
            )}
          </div>

          <div className="px-2 pt-3">
            <Link
              href="/"
              className={`flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition
                ${
                  pathname === "/"
                    ? "bg-[#1f4ed8] text-white"
                    : "text-gray-700 hover:bg-blue-50 hover:text-[#1f4ed8]"
                }`}
            >
              <span>🏠</span>
              Inicio
            </Link>
          </div>

          <nav className="flex-1 px-2 py-3 space-y-1">
  {menuItems.filter((item) => item.name !== "Servicio Técnico" || tieneMantenciones).map((item) => {
    const childActive =
      item.children?.some((child) => isActive(child.href)) ?? false;

    return (
      <div key={item.name}>
        {item.href && (
          <Link
            href={item.href}
            className={`flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition ${
              isActive(item.href) || childActive
                ? "bg-blue-50 text-[#1f4ed8]"
                : "text-gray-700 hover:bg-blue-50 hover:text-[#1f4ed8]"
            }`}
          >
            <span>{item.icon}</span>

            <span className="flex-1">
              {item.name}
            </span>

            {item.href ===
              "/comercial/precios-especiales/vencimientos" && (
              <BadgePreciosVencidos />
            )}
          </Link>
        )}

        {item.name === "Servicio Técnico" && (
          <button
            type="button"
            aria-expanded={servicioAbierto}
            onClick={() => setServicioAbierto((prev) => !prev)}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition ${
              childActive
                ? "bg-blue-50 text-[#1f4ed8]"
                : "text-gray-700 hover:bg-blue-50 hover:text-[#1f4ed8]"
            }`}
          >
            <span>{item.icon}</span>
            <span className="flex-1 text-left">{item.name}</span>
            <span aria-hidden="true">{servicioAbierto ? "▾" : "▸"}</span>
          </button>
        )}

        {item.children && (item.name !== "Servicio Técnico" || servicioAbierto) && (
          <div className="ml-7 mt-1 space-y-1 border-l border-gray-200 pl-2">
            {item.children.map((child) => (
              <Link
                key={child.href}
                href={child.href}
                className={`block rounded-md px-3 py-2 text-sm transition ${
                  isActive(child.href)
                    ? "bg-[#1f4ed8] text-white font-medium"
                    : "text-gray-600 hover:bg-blue-50 hover:text-[#1f4ed8]"
                }`}
              >
                {child.name}
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  })}
</nav>
          {/* ==== Botón login/logout (PC) ==== */}
          <div className="p-4 border-t">
            {session ? (
              <button
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 rounded-md bg-[#1f4ed8] px-3 py-2 text-sm font-medium text-white hover:bg-[#163bb8] transition"
              >
                🚪 Cerrar sesión
              </button>
            ) : (
              <Link
                href="/login"
                className="w-full flex items-center justify-center gap-2 rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 transition"
              >
                🔑 Iniciar sesión
              </Link>
            )}
          </div>
        </aside>

        {/* ==== Barra superior móvil ==== */}
        <div className="md:hidden fixed top-0 left-0 right-0 bg-white border-b flex items-center justify-between px-4 py-3 shadow-sm z-20">
          <h1 className="text-lg font-bold text-[#1f4ed8]">Panel Spartan</h1>
          <button onClick={() => setMobileOpen(!mobileOpen)} className="p-2 rounded-md border text-gray-700">
            {mobileOpen ? "✖️" : "☰"}
          </button>
        </div>

        {/* ==== Menú móvil ==== */}
        {mobileOpen && (
          <div className="fixed inset-0 bg-black bg-opacity-30 z-30">
            <aside className="absolute top-0 left-0 w-64 h-full bg-white shadow-md flex flex-col">
              <div className="px-4 py-6 border-b flex justify-between items-center">
                <h1 className="text-xl font-bold text-[#1f4ed8]">Panel Spartan</h1>
                <button onClick={() => setMobileOpen(false)}>✖️</button>
              </div>

              <div className="px-2 pt-3">
                <Link
                  href="/"
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition
                    ${
                      pathname === "/"
                        ? "bg-[#1f4ed8] text-white"
                        : "text-gray-700 hover:bg-blue-50 hover:text-[#1f4ed8]"
                    }`}
                >
                  <span>🏠</span>
                  Inicio
                </Link>
              </div>

              <nav className="flex-1 px-2 py-3 space-y-1 overflow-y-auto">
  {menuItems.filter((item) => item.name !== "Servicio Técnico" || tieneMantenciones).map((item) => {
    const childActive =
      item.children?.some((child) => isActive(child.href)) ?? false;

    return (
      <div key={item.name}>
        {item.href && (
          <Link
            href={item.href}
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition ${
              isActive(item.href) || childActive
                ? "bg-blue-50 text-[#1f4ed8]"
                : "text-gray-700 hover:bg-blue-50 hover:text-[#1f4ed8]"
            }`}
          >
            <span>{item.icon}</span>

            <span className="flex-1">
              {item.name}
            </span>

            {item.href ===
              "/comercial/precios-especiales/vencimientos" && (
              <BadgePreciosVencidos />
            )}
          </Link>
        )}

        {item.name === "Servicio Técnico" && (
          <button
            type="button"
            aria-expanded={servicioAbierto}
            onClick={() => setServicioAbierto((prev) => !prev)}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium transition ${
              childActive
                ? "bg-blue-50 text-[#1f4ed8]"
                : "text-gray-700 hover:bg-blue-50 hover:text-[#1f4ed8]"
            }`}
          >
            <span>{item.icon}</span>
            <span className="flex-1 text-left">{item.name}</span>
            <span aria-hidden="true">{servicioAbierto ? "▾" : "▸"}</span>
          </button>
        )}

        {item.children && (item.name !== "Servicio Técnico" || servicioAbierto) && (
          <div className="ml-7 mt-1 space-y-1 border-l border-gray-200 pl-2">
            {item.children.map((child) => (
              <Link
                key={child.href}
                href={child.href}
                onClick={() => setMobileOpen(false)}
                className={`block rounded-md px-3 py-2 text-sm transition ${
                  isActive(child.href)
                    ? "bg-[#1f4ed8] text-white font-medium"
                    : "text-gray-600 hover:bg-blue-50 hover:text-[#1f4ed8]"
                }`}
              >
                {child.name}
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  })}
</nav>

              <div className="p-4 border-t">
                {session ? (
                  <button
                    onClick={() => {
                      handleLogout();
                      setMobileOpen(false);
                    }}
                    className="w-full flex items-center justify-center gap-2 rounded-md bg-[#1f4ed8] px-3 py-2 text-sm font-medium text-white hover:bg-[#163bb8] transition"
                  >
                    🚪 Cerrar sesión
                  </button>
                ) : (
                  <Link
                    href="/login"
                    onClick={() => setMobileOpen(false)}
                    className="w-full flex items-center justify-center gap-2 rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 transition"
                  >
                    🔑 Iniciar sesión
                  </Link>
                )}
              </div>
            </aside>
          </div>
        )}

        {/* ==== Contenido principal ==== */}
        <main className="flex-1 min-w-0 p-6 mt-14 md:mt-0 overflow-y-auto">{children}</main>

        {/* ==== Aviso flotante global ==== */}
        <AvisoFlotante />
      </body>
    </html>
  );
}