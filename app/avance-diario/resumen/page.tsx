"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import Link from "next/link";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";

type ReporteRow = {
  fecha_corte: string;
  slpcode: number;
  vendedor: string;
  zona: string | null;
  division: string | null;
  equipo: string | null;

  meta_mes: number | string | null;

  facturado_quimicos: number | string | null;
  facturado_otros: number | string | null;
  facturado_total: number | string | null;

  synced_at: string | null;
};

type GestionRow = {
  id?: number;

  anio: number;
  mes: number;
  slpcode: number;

  proyeccion_total_mes: number | string | null;
  driver: string | null;
  acciones_mitigacion: string | null;
  monto_mitigacion: number | string | null;

  updated_at?: string | null;
  updated_by?: string | null;
};

type FormGestion = {
  proyeccion: string;
  driver: string;
  acciones: string;
  mitigacion: string;
};

function num(value: unknown) {
  const n = Number(value ?? 0);

  return Number.isFinite(n) ? n : 0;
}

function money(value: unknown) {
  return num(value).toLocaleString("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  });
}

function porcentaje(value: number) {
  return `${value.toLocaleString("es-CL", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })}%`;
}

function clasePorcentaje(value: number) {
  if (value >= 100) {
    return "bg-green-100 text-green-800";
  }

  if (value >= 80) {
    return "bg-yellow-100 text-yellow-800";
  }

  return "bg-red-100 text-red-700";
}

function claseDiferencia(value: number) {
  if (value >= 0) {
    return "bg-green-50 text-green-800";
  }

  return "bg-red-50 text-red-700";
}

export default function ResumenAvanceDiarioPage() {
  const supabase = useMemo(
    () => createClientComponentClient(),
    []
  );

  const [rows, setRows] = useState<ReporteRow[]>([]);

  const [gestion, setGestion] = useState<
    Record<number, GestionRow>
  >({});

  const [fechaCorte, setFechaCorte] = useState("");

  const [zonaFiltro, setZonaFiltro] = useState("TODAS");
  const [divisionFiltro, setDivisionFiltro] = useState("TODAS");
  const [equipoFiltro, setEquipoFiltro] = useState("TODOS");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exportandoPDF, setExportandoPDF] = useState(false);
  const [errorPDF, setErrorPDF] = useState("");

  // ============================
  // MODAL GESTIÓN
  // ============================

  const [modalOpen, setModalOpen] = useState(false);

  const [vendedorGestion, setVendedorGestion] =
    useState<ReporteRow | null>(null);

  const [formGestion, setFormGestion] =
    useState<FormGestion>({
      proyeccion: "",
      driver: "",
      acciones: "",
      mitigacion: "",
    });

  const [guardando, setGuardando] = useState(false);
  const [mensajeGestion, setMensajeGestion] = useState("");

  // ============================
  // ÚLTIMA FECHA
  // ============================

  const obtenerUltimaFecha = useCallback(async () => {
    const { data, error } = await supabase
      .from("reporte_ventas_diario")
      .select("fecha_corte")
      .order("fecha_corte", {
        ascending: false,
      })
      .limit(1);

    if (error) {
      throw error;
    }

    return data?.[0]?.fecha_corte || "";
  }, [supabase]);

  // ============================
  // CARGAR DATOS
  // ============================

  const cargar = useCallback(
    async (fechaSolicitada?: string) => {
      try {
        setLoading(true);
        setError("");

        let fecha = fechaSolicitada || fechaCorte;

        if (!fecha) {
          fecha = await obtenerUltimaFecha();

          if (!fecha) {
            setError(
              "No existen datos de Avance Diario."
            );

            setRows([]);
            return;
          }

          setFechaCorte(fecha);
        }

        const [anioTexto, mesTexto] = fecha.split("-");

        const anio = Number(anioTexto);
        const mes = Number(mesTexto);

        const [
          reporteResult,
          gestionResult,
        ] = await Promise.all([
          supabase
            .from("reporte_ventas_diario")
            .select(`
              fecha_corte,
              slpcode,
              vendedor,
              zona,
              division,
              equipo,
              meta_mes,
              facturado_quimicos,
              facturado_otros,
              facturado_total,
              synced_at
            `)
            .eq("fecha_corte", fecha)
            .order("zona")
            .order("vendedor"),

          supabase
            .from("avance_mensual_gestion")
            .select(`
              id,
              anio,
              mes,
              slpcode,
              proyeccion_total_mes,
              driver,
              acciones_mitigacion,
              monto_mitigacion,
              updated_at,
              updated_by
            `)
            .eq("anio", anio)
            .eq("mes", mes),
        ]);

        if (reporteResult.error) {
          throw reporteResult.error;
        }

        if (gestionResult.error) {
          throw gestionResult.error;
        }

        const reporte =
          (reporteResult.data || []) as ReporteRow[];

        const gestionRows =
          (gestionResult.data || []) as GestionRow[];

        const mapa: Record<number, GestionRow> = {};

        gestionRows.forEach((g) => {
          mapa[Number(g.slpcode)] = g;
        });

        setRows(reporte);
        setGestion(mapa);
      } catch (err: any) {
        console.error(err);

        setError(
          err?.message ||
            "No fue posible cargar el resumen."
        );
      } finally {
        setLoading(false);
      }
    },
    [
      supabase,
      fechaCorte,
      obtenerUltimaFecha,
    ]
  );

  useEffect(() => {
    cargar();
  }, []);

  // ============================
  // FILTROS
  // ============================

  const zonas = useMemo(() => {
    return [
      ...new Set(
        rows
          .map((r) => r.zona || "")
          .filter(Boolean)
      ),
    ].sort();
  }, [rows]);

  const divisiones = useMemo(() => {
    return [
      ...new Set(
        rows
          .filter(
            (r) =>
              zonaFiltro === "TODAS" ||
              r.zona === zonaFiltro
          )
          .map((r) => r.division || "")
          .filter(Boolean)
      ),
    ].sort();
  }, [rows, zonaFiltro]);

  const equipos = useMemo(() => {
    return [
      ...new Set(
        rows
          .filter((r) => {
            if (
              zonaFiltro !== "TODAS" &&
              r.zona !== zonaFiltro
            ) {
              return false;
            }

            if (
              divisionFiltro !== "TODAS" &&
              r.division !== divisionFiltro
            ) {
              return false;
            }

            return true;
          })
          .map((r) => r.equipo || "")
          .filter(Boolean)
      ),
    ].sort();
  }, [
    rows,
    zonaFiltro,
    divisionFiltro,
  ]);

  const filtrados = useMemo(() => {
    return rows.filter((r) => {
      if (
        zonaFiltro !== "TODAS" &&
        r.zona !== zonaFiltro
      ) {
        return false;
      }

      if (
        divisionFiltro !== "TODAS" &&
        r.division !== divisionFiltro
      ) {
        return false;
      }

      if (
        equipoFiltro !== "TODOS" &&
        r.equipo !== equipoFiltro
      ) {
        return false;
      }

      return true;
    });
  }, [
    rows,
    zonaFiltro,
    divisionFiltro,
    equipoFiltro,
  ]);

  useEffect(() => {
    setDivisionFiltro("TODAS");
    setEquipoFiltro("TODOS");
  }, [zonaFiltro]);

  useEffect(() => {
    setEquipoFiltro("TODOS");
  }, [divisionFiltro]);

  useEffect(() => {
    setErrorPDF("");
  }, [fechaCorte, zonaFiltro, divisionFiltro, equipoFiltro, rows]);

  // ============================
  // CÁLCULO FILA
  // ============================

  function calcular(r: ReporteRow) {
    const meta = num(r.meta_mes);

    const quimicos = num(
      r.facturado_quimicos
    );

    const otros = num(
      r.facturado_otros
    );

    const ventaTotal = num(
      r.facturado_total
    );

    const g = gestion[r.slpcode];

    const proyeccion = num(
      g?.proyeccion_total_mes
    );

    const mitigacion = num(
      g?.monto_mitigacion
    );

    const avance =
      meta > 0
        ? (quimicos / meta) * 100
        : 0;

    const cumplimiento =
      meta > 0
        ? (proyeccion / meta) * 100
        : 0;

    const diferencia =
      proyeccion - meta;

    const total =
      proyeccion + mitigacion;

    const cumplimientoFinal =
      meta > 0
        ? (total / meta) * 100
        : 0;

    return {
      meta,
      quimicos,
      otros,
      ventaTotal,
      avance,
      proyeccion,
      cumplimiento,
      diferencia,
      mitigacion,
      total,
      cumplimientoFinal,
    };
  }

  // ============================
  // AGRUPAR POR ZONA
  // ============================

  const grupos = useMemo(() => {
    const mapa = new Map<
      string,
      ReporteRow[]
    >();

    filtrados.forEach((r) => {
      const zona =
        r.zona || "SIN ZONA";

      if (!mapa.has(zona)) {
        mapa.set(zona, []);
      }

      mapa.get(zona)!.push(r);
    });

    const ordenZona: Record<
      string,
      number
    > = {
      CENTRO: 1,
      NORTE: 2,
      SUR: 3,
    };

    return [...mapa.entries()].sort(
      ([a], [b]) =>
        (ordenZona[a] || 99) -
        (ordenZona[b] || 99)
    );
  }, [filtrados]);

  // ============================
  // TOTALIZAR
  // ============================

  function totalizar(lista: ReporteRow[]) {
    let meta = 0;
    let quimicos = 0;
    let otros = 0;
    let ventaTotal = 0;
    let proyeccion = 0;
    let mitigacion = 0;

    lista.forEach((r) => {
      const c = calcular(r);

      meta += c.meta;
      quimicos += c.quimicos;
      otros += c.otros;
      ventaTotal += c.ventaTotal;
      proyeccion += c.proyeccion;
      mitigacion += c.mitigacion;
    });

    const avance =
      meta > 0
        ? (quimicos / meta) * 100
        : 0;

    const cumplimiento =
      meta > 0
        ? (proyeccion / meta) * 100
        : 0;

    const diferencia =
      proyeccion - meta;

    const total =
      proyeccion + mitigacion;

    const cumplimientoFinal =
      meta > 0
        ? (total / meta) * 100
        : 0;

    return {
      meta,
      quimicos,
      otros,
      ventaTotal,
      avance,
      proyeccion,
      cumplimiento,
      diferencia,
      mitigacion,
      total,
      cumplimientoFinal,
    };
  }

  const totalEmpresa = useMemo(
    () => totalizar(filtrados),
    [
      filtrados,
      gestion,
    ]
  );

  // ============================
  // EXPORTAR PDF DEL RESUMEN FILTRADO
  // ============================

  async function descargarPDF() {
    if (exportandoPDF || loading || error || !filtrados.length) return;

    // Evita etiquetar datos de una fecha con otra fecha seleccionada.
    const fechaReporte = filtrados[0].fecha_corte;
    if (
      fechaReporte !== fechaCorte ||
      filtrados.some((r) => r.fecha_corte !== fechaReporte)
    ) {
      setErrorPDF("Pulsa Actualizar para cargar la fecha de corte antes de descargar el PDF.");
      return;
    }

    setExportandoPDF(true);
    setErrorPDF("");

    try {
      // Capturar los datos y filtros visibles antes de cargar las librerías.
      type RGB = [number, number, number];
      type Calculo = ReturnType<typeof calcular>;
      type FilaPDF = {
        tipo: "total" | "zona" | "detalle";
        valores: Calculo;
        celdas: string[];
      };

      const montoPDF = (valor: number) =>
        money(valor).replace(/[\u00a0\u202f]/g, " ");

      const construirFila = (
        tipo: FilaPDF["tipo"],
        zona: string,
        nombre: string,
        c: Calculo
      ): FilaPDF => ({
        tipo,
        valores: c,
        celdas: [
          zona,
          nombre,
          montoPDF(c.meta),
          montoPDF(c.quimicos),
          porcentaje(c.avance),
          montoPDF(c.otros),
          montoPDF(c.ventaTotal),
          montoPDF(c.proyeccion),
          porcentaje(c.cumplimiento),
          montoPDF(c.diferencia),
          montoPDF(c.mitigacion),
          montoPDF(c.total),
          porcentaje(c.cumplimientoFinal),
        ],
      });

      const filasPDF: FilaPDF[] = [
        construirFila("total", "", "TOTAL", totalEmpresa),
      ];

      for (const [zona, lista] of grupos) {
        filasPDF.push(
          construirFila("zona", zona, `Total ${zona}`, totalizar(lista))
        );

        for (const r of lista) {
          filasPDF.push(
            construirFila("detalle", r.zona || "", r.vendedor, calcular(r))
          );
        }
      }

      const fechaVisible = fechaReporte.split("-").reverse().join("-");
      const filtrosPDF =
        `Zona: ${zonaFiltro}   |   División: ${divisionFiltro}   |   Equipo: ${equipoFiltro}`;
      const cantidadEjecutivos = filtrados.length;

      const [{ jsPDF }, { autoTable }] = await Promise.all([
        import("jspdf"),
        import("jspdf-autotable"),
      ]);

      const doc = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: "a4",
        compress: true,
      });

      doc.setProperties({
        title: "Resumen de Cierre Comercial",
        subject: "Avance real y proyección de cierre",
        author: "SpartanOne",
      });

      const ancho = doc.internal.pageSize.getWidth();
      const alto = doc.internal.pageSize.getHeight();
      const margen = 10;

      const azul: RGB = [25, 49, 91];
      const texto: RGB = [31, 41, 55];
      const gris: RGB = [107, 114, 128];

      // Mantiene la tabla debajo de los filtros, aun si sus nombres son largos.
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      const lineasFiltros: string[] = doc.splitTextToSize(
        filtrosPDF,
        ancho - margen * 2
      );
      const inicioTabla = 29 + lineasFiltros.length * 4;

      const semaforo = (valor: number): { fondo: RGB; color: RGB } => {
        if (valor >= 100) return {
          fondo: [220, 252, 231], color: [22, 101, 52],
        };
        if (valor >= 80) return {
          fondo: [254, 249, 195], color: [133, 77, 14],
        };
        return {
          fondo: [254, 226, 226], color: [185, 28, 28],
        };
      };

      // Ancho útil: 277 mm. Todas las columnas caben en una página A4 horizontal.
      const anchos = [15, 44, 22, 23, 12, 21, 22, 24, 12, 23, 21, 25, 13];
      const columnas = Object.fromEntries(
        anchos.map((cellWidth, index) => [
          index,
          { cellWidth, halign: index < 2 ? "left" as const : "right" as const },
        ])
      );

      autoTable(doc, {
        startY: inicioTabla,
        margin: { top: inicioTabla, bottom: 15, left: margen, right: margen },
        tableWidth: anchos.reduce((a, b) => a + b, 0),
        theme: "grid",
        showHead: "everyPage",
        rowPageBreak: "avoid",

        head: [
          [
            {
              content: "AVANCE REAL",
              colSpan: 7,
              styles: {
                halign: "left",
                fillColor: [229, 234, 241],
                textColor: azul,
                fontSize: 9,
              },
            },
            {
              content: "PROYECCIÓN / GESTIÓN DE CIERRE",
              colSpan: 6,
              styles: {
                halign: "center",
                fillColor: [254, 249, 195],
                textColor: texto,
                fontSize: 9,
              },
            },
          ],
          [
            "Zona",
            "Empleado Ventas",
            "Meta del Mes",
            "Vta Neta Químicos",
            "% Tot",
            "Venta Neta Otros",
            "Venta Neta Total",
            "Proyección Total Mes",
            "% Cum",
            "Diferencia",
            "$$ Mitigación",
            "Total",
            "% Cum",
          ],
        ],
        body: filasPDF.map((fila) => fila.celdas),

        styles: {
          font: "helvetica",
          fontSize: 7.5,
          cellPadding: { top: 2, bottom: 2, left: 1.3, right: 1.3 },
          overflow: "linebreak",
          valign: "middle",
          lineWidth: 0.13,
          lineColor: [210, 215, 222],
          textColor: texto,
        },
        headStyles: {
          fontStyle: "bold",
          fontSize: 7.4,
          halign: "center",
          fillColor: [241, 243, 246],
          textColor: texto,
        },
        columnStyles: columnas,

        didParseCell: ({ section, row, column, cell }) => {
          const col = column.index;

          if (section === "head") {
            if (row.index === 1) {
              cell.styles.halign = "center";
              if (col === 7 || col === 10) {
                cell.styles.fillColor = [253, 224, 71];
              } else if (col === 8 || col === 11 || col === 12) {
                cell.styles.fillColor = [134, 239, 172];
              }
            }
            return;
          }

          if (section !== "body") return;
          const fila = filasPDF[row.index];
          if (!fila) return;

          const esTotal = fila.tipo !== "detalle";
          const c = fila.valores;
          cell.styles.fillColor = esTotal ? [229, 231, 235] : [255, 255, 255];
          if (esTotal || col === 6 || col === 11) {
            cell.styles.fontStyle = "bold";
          }

          if (col === 7 || col === 10) {
            cell.styles.fillColor = esTotal ? [254, 249, 195] : [254, 252, 232];
          } else if (col === 11) {
            cell.styles.fillColor = esTotal ? [220, 252, 231] : [240, 253, 244];
          } else if (col === 9) {
            cell.styles.fillColor =
              c.diferencia >= 0 ? [240, 253, 244] : [254, 242, 242];
            cell.styles.textColor =
              c.diferencia >= 0 ? [22, 101, 52] : [185, 28, 28];
          } else if (col === 4 || col === 8 || col === 12) {
            const valor =
              col === 4 ? c.avance : col === 8 ? c.cumplimiento : c.cumplimientoFinal;
            const color = semaforo(valor);
            cell.styles.fillColor = color.fondo;
            cell.styles.textColor = color.color;
          }
        },
      });

      // Encabezado y pie corporativos en todas las páginas.
      const paginas = doc.getNumberOfPages();

      for (let pagina = 1; pagina <= paginas; pagina++) {
        doc.setPage(pagina);

        doc.setFillColor(...azul);
        doc.rect(margen, 8, ancho - margen * 2, 14, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(14);
        doc.text("SpartanOne", margen + 4, 16.8);
        doc.setFontSize(11);
        doc.text("Resumen de Cierre Comercial", ancho - margen - 4, 16.8, {
          align: "right",
        });

        doc.setTextColor(...texto);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.text(`Fecha de corte: ${fechaVisible}`, margen, 27);
        doc.text(
          `${cantidadEjecutivos} registros de ejecutivos`,
          ancho - margen,
          27,
          { align: "right" }
        );

        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(...gris);
        doc.text(lineasFiltros, margen, 31);

        doc.setDrawColor(210, 215, 222);
        doc.setLineWidth(0.2);
        doc.line(margen, alto - 11, ancho - margen, alto - 11);
        doc.setFontSize(7.5);
        doc.text("SpartanOne | Control de Gestión | Montos en CLP", margen, alto - 6);
        doc.text(`Página ${pagina} de ${paginas}`, ancho - margen, alto - 6, {
          align: "right",
        });
      }

      doc.save(`Resumen_Cierre_Comercial_${fechaReporte}.pdf`);
    } catch (err) {
      console.error("Error exportando resumen de cierre:", err);
      setErrorPDF("No fue posible generar el PDF. Intenta nuevamente.");
    } finally {
      setExportandoPDF(false);
    }
  }

  // ============================
  // ABRIR GESTIÓN
  // ============================

  function abrirGestion(r: ReporteRow) {
    const actual =
      gestion[r.slpcode];

    setVendedorGestion(r);

    setFormGestion({
      proyeccion:
        actual?.proyeccion_total_mes != null
          ? String(
              actual.proyeccion_total_mes
            )
          : "",

      driver:
        actual?.driver || "",

      acciones:
        actual?.acciones_mitigacion ||
        "",

      mitigacion:
        actual?.monto_mitigacion != null
          ? String(
              actual.monto_mitigacion
            )
          : "",
    });

    setMensajeGestion("");
    setModalOpen(true);
  }

  // ============================
  // GUARDAR GESTIÓN
  // ============================

  async function guardarGestion() {
    if (
      !vendedorGestion ||
      !fechaCorte
    ) {
      return;
    }

    try {
      setGuardando(true);
      setMensajeGestion("");

      const [anioTexto, mesTexto] =
        fechaCorte.split("-");

      const anio = Number(anioTexto);
      const mes = Number(mesTexto);

      const {
        data: sessionData,
      } =
        await supabase.auth.getSession();

      const email =
        sessionData.session?.user?.email ||
        null;

      const payload = {
        anio,
        mes,

        slpcode:
          vendedorGestion.slpcode,

        proyeccion_total_mes: num(
          formGestion.proyeccion
        ),

        driver:
          formGestion.driver.trim() ||
          null,

        acciones_mitigacion:
          formGestion.acciones.trim() ||
          null,

        monto_mitigacion: num(
          formGestion.mitigacion
        ),

        updated_at:
          new Date().toISOString(),

        updated_by: email,
      };

      const {
        data,
        error,
      } = await supabase
        .from(
          "avance_mensual_gestion"
        )
        .upsert(payload, {
          onConflict:
            "anio,mes,slpcode",
        })
        .select()
        .single();

      if (error) {
        throw error;
      }

      setGestion((prev) => ({
        ...prev,
        [vendedorGestion.slpcode]:
          data as GestionRow,
      }));

      setMensajeGestion(
        "Gestión guardada correctamente."
      );

      setTimeout(() => {
        setModalOpen(false);
      }, 700);
    } catch (err: any) {
      console.error(err);

      setMensajeGestion(
        err?.message ||
          "No fue posible guardar."
      );
    } finally {
      setGuardando(false);
    }
  }

  // ============================
  // RENDER
  // ============================

  return (
    <div className="space-y-5">
      {/* CABECERA */}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between print:hidden">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            Resumen de Cierre
          </h1>

          <p className="mt-1 text-sm text-gray-500">
            Ventas reales SAP +
            proyección y gestión
            comercial mensual.
          </p>
        </div>

        <div className="flex gap-2">
          <Link
            href="/tablero-control"
            className="rounded-lg border bg-white px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50"
          >
            ← Tablero de Control
          </Link>

          <button
            type="button"
            onClick={descargarPDF}
            disabled={exportandoPDF || loading || !!error || !filtrados.length}
            className="rounded-lg bg-[#1f4ed8] px-4 py-2 text-sm font-semibold text-white hover:bg-[#163bb8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {exportandoPDF ? "Generando PDF..." : "Descargar PDF"}
          </button>
        </div>
      </div>

      {/* FILTROS */}

      <div className="rounded-xl border bg-white p-4 shadow-sm print:hidden">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          <Filtro label="Fecha de corte">
            <input
              type="date"
              value={fechaCorte}
              onChange={(e) =>
                setFechaCorte(
                  e.target.value
                )
              }
              className="w-full rounded-lg border px-3 py-2"
            />
          </Filtro>

          <Filtro label="Zona">
            <select
              value={zonaFiltro}
              onChange={(e) =>
                setZonaFiltro(
                  e.target.value
                )
              }
              className="w-full rounded-lg border px-3 py-2"
            >
              <option value="TODAS">
                Todas
              </option>

              {zonas.map((z) => (
                <option
                  key={z}
                  value={z}
                >
                  {z}
                </option>
              ))}
            </select>
          </Filtro>

          <Filtro label="División">
            <select
              value={divisionFiltro}
              onChange={(e) =>
                setDivisionFiltro(
                  e.target.value
                )
              }
              className="w-full rounded-lg border px-3 py-2"
            >
              <option value="TODAS">
                Todas
              </option>

              {divisiones.map((d) => (
                <option
                  key={d}
                  value={d}
                >
                  {d}
                </option>
              ))}
            </select>
          </Filtro>

          <Filtro label="Equipo">
            <select
              value={equipoFiltro}
              onChange={(e) =>
                setEquipoFiltro(
                  e.target.value
                )
              }
              className="w-full rounded-lg border px-3 py-2"
            >
              <option value="TODOS">
                Todos
              </option>

              {equipos.map((e) => (
                <option
                  key={e}
                  value={e}
                >
                  {e}
                </option>
              ))}
            </select>
          </Filtro>

          <div className="flex items-end">
            <button
              onClick={() =>
                cargar(fechaCorte)
              }
              className="w-full rounded-lg bg-[#1f4ed8] px-4 py-2 font-semibold text-white"
            >
              {loading
                ? "Cargando..."
                : "Actualizar"}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700">
          {error}
        </div>
      )}

      {errorPDF && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-700 print:hidden">
          {errorPDF}
        </div>
      )}

      {/* TABLA */}

      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
        <table className="min-w-[1650px] w-full border-collapse text-[11px]">
          <thead>
            <tr>
              <th
                colSpan={7}
                className="border bg-gray-100 px-2 py-2 text-left text-sm font-bold"
              >
                AVANCE REAL
              </th>

              <th
                colSpan={7}
                className="border bg-yellow-100 px-2 py-2 text-center text-sm font-bold"
              >
                PROYECCIÓN / GESTIÓN DE CIERRE
              </th>
            </tr>

            <tr>
              <Th>Zona</Th>

              <Th>
                Empleado Ventas
              </Th>

              <Th>
                Meta del Mes
              </Th>

              <Th>
                Vta Neta Químicos
              </Th>

              <Th>% Tot</Th>

              <Th>
                Venta Neta Otros
              </Th>

              <Th>
                Venta Neta Total
              </Th>

              <Th amarillo>
                Proyección Total Mes
              </Th>

              <Th verde>
                % Cum
              </Th>

              <Th>
                Diferencia
              </Th>

              <Th amarillo>
                $$ Mitigación
              </Th>

              <Th verde>
                Total
              </Th>

              <Th verde>
                % Cum
              </Th>

              <Th>
                Gestión
              </Th>
            </tr>
          </thead>

          <tbody>
            {/* TOTAL EMPRESA */}

            <FilaTotal
              zona=""
              nombre="TOTAL"
              t={totalEmpresa}
            />

            {grupos.map(
              ([zona, lista]) => {
                const totalZona =
                  totalizar(lista);

                return (
                  <React.Fragment
                    key={zona}
                  >
                    <FilaTotal
                      zona={zona}
                      nombre={`Total ${zona}`}
                      t={totalZona}
                    />

                    {lista.map((r) => {
                      const c =
                        calcular(r);

                      const tieneGestion =
                        !!gestion[
                          r.slpcode
                        ];

                      return (
                        <tr
                          key={`${r.fecha_corte}-${r.slpcode}`}
                        >
                          <Td izquierda>
                            {r.zona}
                          </Td>

                          <Td
                            izquierda
                            fuerte
                          >
                            {r.vendedor}
                          </Td>

                          <Td>
                            {money(
                              c.meta
                            )}
                          </Td>

                          <Td>
                            {money(
                              c.quimicos
                            )}
                          </Td>

                          <Td
                            clase={clasePorcentaje(
                              c.avance
                            )}
                          >
                            {porcentaje(
                              c.avance
                            )}
                          </Td>

                          <Td>
                            {money(
                              c.otros
                            )}
                          </Td>

                          <Td fuerte>
                            {money(
                              c.ventaTotal
                            )}
                          </Td>

                          <Td clase="bg-yellow-50">
                            {money(
                              c.proyeccion
                            )}
                          </Td>

                          <Td
                            clase={clasePorcentaje(
                              c.cumplimiento
                            )}
                          >
                            {porcentaje(
                              c.cumplimiento
                            )}
                          </Td>

                          <Td
                            clase={claseDiferencia(
                              c.diferencia
                            )}
                          >
                            {money(
                              c.diferencia
                            )}
                          </Td>

                          <Td clase="bg-yellow-50">
                            {money(
                              c.mitigacion
                            )}
                          </Td>

                          <Td
                            fuerte
                            clase="bg-green-50"
                          >
                            {money(
                              c.total
                            )}
                          </Td>

                          <Td
                            clase={clasePorcentaje(
                              c.cumplimientoFinal
                            )}
                          >
                            {porcentaje(
                              c.cumplimientoFinal
                            )}
                          </Td>

                          <td className="border px-2 py-2 text-center print:hidden">
                            <button
                              onClick={() =>
                                abrirGestion(
                                  r
                                )
                              }
                              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                                tieneGestion
                                  ? "bg-green-100 text-green-800 hover:bg-green-200"
                                  : "bg-blue-100 text-blue-800 hover:bg-blue-200"
                              }`}
                            >
                              {tieneGestion
                                ? "📝 Editar"
                                : "＋ Gestionar"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              }
            )}
          </tbody>
        </table>
      </div>

      {/* MODAL GESTIÓN */}

      {modalOpen &&
        vendedorGestion && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden">
            <div className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl">
              {/* HEADER */}

              <div className="flex items-start justify-between border-b p-5">
                <div>
                  <h2 className="text-xl font-bold text-gray-900">
                    Gestión de Cierre
                  </h2>

                  <p className="mt-1 text-sm text-gray-500">
                    {
                      vendedorGestion.vendedor
                    }
                  </p>

                  <p className="text-xs text-gray-400">
                    {fechaCorte.slice(
                      0,
                      7
                    )}
                  </p>
                </div>

                <button
                  onClick={() =>
                    setModalOpen(
                      false
                    )
                  }
                  className="rounded-lg px-3 py-2 text-gray-500 hover:bg-gray-100"
                >
                  ✕
                </button>
              </div>

              {/* RESUMEN */}

              <div className="grid grid-cols-2 gap-3 border-b bg-gray-50 p-5 md:grid-cols-3">
                <MiniKpi
                  label="Meta"
                  value={money(
                    vendedorGestion.meta_mes
                  )}
                />

                <MiniKpi
                  label="Venta Químicos"
                  value={money(
                    vendedorGestion.facturado_quimicos
                  )}
                />

                <MiniKpi
                  label="Venta Total"
                  value={money(
                    vendedorGestion.facturado_total
                  )}
                />
              </div>

              {/* FORM */}

              <div className="space-y-4 p-5">
                <div>
                  <label className="mb-1 block text-sm font-semibold text-gray-700">
                    Proyección Total Mes
                  </label>

                  <input
                    type="number"
                    value={
                      formGestion.proyeccion
                    }
                    onChange={(e) =>
                      setFormGestion(
                        (prev) => ({
                          ...prev,
                          proyeccion:
                            e.target
                              .value,
                        })
                      )
                    }
                    placeholder="Ej: 50000000"
                    className="w-full rounded-lg border px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-gray-700">
                    Driver / Causa
                  </label>

                  <textarea
                    value={
                      formGestion.driver
                    }
                    onChange={(e) =>
                      setFormGestion(
                        (prev) => ({
                          ...prev,
                          driver:
                            e.target
                              .value,
                        })
                      )
                    }
                    rows={3}
                    placeholder="Ej: Cliente posterga OC para última semana del mes..."
                    className="w-full resize-none rounded-lg border px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-gray-700">
                    Acciones de Mitigación
                  </label>

                  <textarea
                    value={
                      formGestion.acciones
                    }
                    onChange={(e) =>
                      setFormGestion(
                        (prev) => ({
                          ...prev,
                          acciones:
                            e.target
                              .value,
                        })
                      )
                    }
                    rows={4}
                    placeholder="Ej: Recuperar pedido cliente X, seguimiento cliente Y..."
                    className="w-full resize-none rounded-lg border px-3 py-2"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-sm font-semibold text-gray-700">
                    Monto de Mitigación
                  </label>

                  <input
                    type="number"
                    value={
                      formGestion.mitigacion
                    }
                    onChange={(e) =>
                      setFormGestion(
                        (prev) => ({
                          ...prev,
                          mitigacion:
                            e.target
                              .value,
                        })
                      )
                    }
                    placeholder="Ej: 5000000"
                    className="w-full rounded-lg border px-3 py-2"
                  />
                </div>

                {mensajeGestion && (
                  <div
                    className={`rounded-lg p-3 text-sm ${
                      mensajeGestion.includes(
                        "correctamente"
                      )
                        ? "bg-green-50 text-green-700"
                        : "bg-red-50 text-red-700"
                    }`}
                  >
                    {mensajeGestion}
                  </div>
                )}
              </div>

              {/* FOOTER */}

              <div className="flex justify-end gap-2 border-t p-5">
                <button
                  onClick={() =>
                    setModalOpen(
                      false
                    )
                  }
                  disabled={
                    guardando
                  }
                  className="rounded-lg border px-4 py-2 text-sm font-semibold text-gray-700"
                >
                  Cancelar
                </button>

                <button
                  onClick={
                    guardarGestion
                  }
                  disabled={
                    guardando
                  }
                  className="rounded-lg bg-[#1f4ed8] px-5 py-2 text-sm font-semibold text-white hover:bg-[#163bb8] disabled:opacity-50"
                >
                  {guardando
                    ? "Guardando..."
                    : "Guardar Gestión"}
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}

// ============================
// COMPONENTES
// ============================

function Filtro({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-semibold uppercase text-gray-500">
        {label}
      </label>

      {children}
    </div>
  );
}

function MiniKpi({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div>
      <div className="text-xs uppercase text-gray-500">
        {label}
      </div>

      <div className="mt-1 font-bold text-gray-900">
        {value}
      </div>
    </div>
  );
}

function Th({
  children,
  amarillo = false,
  verde = false,
}: {
  children: React.ReactNode;
  amarillo?: boolean;
  verde?: boolean;
}) {
  return (
    <th
      className={`border px-2 py-2 text-center font-bold ${
        amarillo
          ? "bg-yellow-300"
          : verde
          ? "bg-green-300"
          : "bg-gray-100"
      }`}
    >
      {children}
    </th>
  );
}

function Td({
  children,
  izquierda = false,
  fuerte = false,
  clase = "",
}: {
  children: React.ReactNode;
  izquierda?: boolean;
  fuerte?: boolean;
  clase?: string;
}) {
  return (
    <td
      className={`border px-2 py-2 ${
        izquierda
          ? "text-left"
          : "text-right"
      } ${
        fuerte
          ? "font-semibold"
          : ""
      } ${clase}`}
    >
      {children}
    </td>
  );
}

function FilaTotal({
  zona,
  nombre,
  t,
}: {
  zona: string;
  nombre: string;

  t: {
    meta: number;
    quimicos: number;
    otros: number;
    ventaTotal: number;
    avance: number;
    proyeccion: number;
    cumplimiento: number;
    diferencia: number;
    mitigacion: number;
    total: number;
    cumplimientoFinal: number;
  };
}) {
  return (
    <tr className="bg-gray-200 font-bold">
      <Td izquierda>
        {zona}
      </Td>

      <Td izquierda>
        {nombre}
      </Td>

      <Td>
        {money(t.meta)}
      </Td>

      <Td>
        {money(t.quimicos)}
      </Td>

      <Td
        clase={clasePorcentaje(
          t.avance
        )}
      >
        {porcentaje(t.avance)}
      </Td>

      <Td>
        {money(t.otros)}
      </Td>

      <Td>
        {money(t.ventaTotal)}
      </Td>

      <Td clase="bg-yellow-100">
        {money(t.proyeccion)}
      </Td>

      <Td
        clase={clasePorcentaje(
          t.cumplimiento
        )}
      >
        {porcentaje(
          t.cumplimiento
        )}
      </Td>

      <Td
        clase={claseDiferencia(
          t.diferencia
        )}
      >
        {money(
          t.diferencia
        )}
      </Td>

      <Td clase="bg-yellow-100">
        {money(
          t.mitigacion
        )}
      </Td>

      <Td
        fuerte
        clase="bg-green-100"
      >
        {money(t.total)}
      </Td>

      <Td
        clase={clasePorcentaje(
          t.cumplimientoFinal
        )}
      >
        {porcentaje(
          t.cumplimientoFinal
        )}
      </Td>

      <td className="border bg-gray-200" />
    </tr>
  );
}