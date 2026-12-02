
"use client";

import Link from "next/link";
import { motion } from "framer-motion";

export default function ServicioTecnicoPage() {
  const modules = [
    {
      href: "/servicio-tecnico/mantenciones",
      icon: "📅",
      title: "Mantenciones",
      desc: "Consulta la programación y el seguimiento de las mantenciones preventivas de tus clientes.",
      color: "bg-blue-50",
    },
  ];

  return (
    <div className="min-h-screen bg-zinc-50 p-6">
      <h1 className="text-2xl font-bold text-[#2B6CFF] mb-6">
        🔧 Módulo de Servicio Técnico
      </h1>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {modules.map((m) => (
          <motion.div
            key={m.href}
            whileHover={{ scale: 1.03 }}
            transition={{ type: "spring", stiffness: 300 }}
          >
            <Link
              href={m.href}
              className={`block rounded-2xl border bg-white shadow-sm hover:shadow-lg transition p-6 ${m.color}`}
            >
              <div className="text-3xl mb-3">{m.icon}</div>

              <h2 className="text-lg font-semibold text-[#2B6CFF] mb-1">
                {m.title}
              </h2>

              <p className="text-sm text-zinc-600 leading-snug">
                {m.desc}
              </p>
            </Link>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
