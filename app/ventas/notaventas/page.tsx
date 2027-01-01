"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { guardarPdfYEnviarSinEstado } from "@/lib/utils/guardar-notaventa";
import html2canvas from "html2canvas";
import { generarPdfNotaVenta } from "@/lib/utils/pdf-notaventa";

import jsPDF from "jspdf";
import { useSearchParams } from "next/navigation";
import { createClientComponentClient } from "@supabase/auth-helpers-nextjs";



/* ============================================================================
   [A] HELPERS GENERALES
   ============================================================================ */

   function normalize(s: string) {
    return (s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();
  }
  
  function num(x: unknown) {
    if (typeof x === "string") {
      let cleaned = x.trim().replace(/\s/g, "");
  
      // Si contiene coma, asumimos formato chileno:
      // 2.093,55 -> 2093.55
      if (cleaned.includes(",")) {
        cleaned = cleaned.replace(/\./g, "").replace(",", ".");
      }
  
      const v = Number(cleaned);
      return Number.isFinite(v) ? v : 0;
    }
  
    const v = Number(x);
    return Number.isFinite(v) ? v : 0;
  }
  
  function normalizarCodigo(value: unknown): string {
    return String(value ?? "")
      .trim()
      .toUpperCase();
  }
  
  function clamp(n: number, min: number, max: number) {
    return Math.max(min, Math.min(max, n));
  }
  
  function money(n: number) {
    return (n || 0).toLocaleString("es-CL", {
      style: "currency",
      currency: "CLP",
      maximumFractionDigits: 0,
    });
  }
  function calcularFechaEntrega(): string {
    const ahora = new Date();
    const entrega = new Date(ahora);
  
    if (ahora.getHours() < 13) {
      entrega.setDate(entrega.getDate() + 1);
    } else {
      entrega.setDate(entrega.getDate() + 2);
    }
  
    const dia = String(entrega.getDate()).padStart(2, "0");
    const mes = String(entrega.getMonth() + 1).padStart(2, "0");
    const anio = entrega.getFullYear();
  
    return `${dia}-${mes}-${anio}`;
  }
  
  async function fileToBase64(
    file: File
  ): Promise<{ base64: string; mime: string }> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
  
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
  
        resolve({
          base64: dataUrl.split(",")[1] || "",
          mime: file.type || "application/octet-stream",
        });
      };
  
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }
  /* ============================================================================
   [B] LECTURA DE CSVs (Google Sheets) — sin dependencias
   ============================================================================ */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  const pushCell = () => {
    row.push(cell);
    cell = "";
  };
  const pushRow = () => {
    if (row.length) rows.push(row);
    row = [];
  };

  const s = (text || "").replace(/\r/g, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ",") pushCell();
      else if (ch === "\n") {
        pushCell();
        pushRow();
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length || row.length) {
    pushCell();
    pushRow();
  }
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((c) => c === "")) continue;
    const obj: Record<string, string> = {};
    headers.forEach((h, j) => (obj[h] = (r[j] ?? "").trim()));
    out.push(obj);
  }
  return out;
}

async function fetchCsv(spreadsheetId: string, gid: string | number) {
  const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/export?format=csv&gid=${gid}`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`CSV ${res.status}`);
  const text = await res.text();
  return parseCsv(text);
}

async function loadSheetSmart(spreadsheetId: string, gid: string | number, label: string) {
  try {
    return await fetchCsv(spreadsheetId, gid);
  } catch {
    throw new Error(`${label}: no se pudo leer`);
  }
}

function normalizeGoogleSheetUrl(url: string) {
  const m = (url || "").match(/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  const id = m ? m[1] : "";
  let gid = "0";
  const g = (url || "").match(/[?&#]gid=([0-9]+)/);
  if (g) gid = g[1];
  return { id, gid };
}

/* ============================================================================
   [C] TIPOS
   ============================================================================ */
type Client = {
  nombre: string;
  rut: string;
  codigo: string;
  ejecutivo: string;
  direccion: string;
  comuna: string;
};
type Product = { code: string; name: string; price_list: number; kilos: number };

type PrecioEspecial = {
  codigoSN: string;
  articulo: string;
  precio: number;
  fechaInicio: string;
  vencimiento: string;
  moneda: string;
  validoSap: boolean;
  tienePeriodos: boolean;
};

// Las fechas de SAP son fechas calendario, no instantes UTC.
function fechaHoyChile(): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
  return `${parte("year")}-${parte("month")}-${parte("day")}`;
}

function fechaSap(value: unknown): string {
  if (value === "" || value === null) return "";
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Fecha de precio especial inválida");
  }
  const fecha = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== value) {
    throw new Error("Fecha de precio especial inválida");
  }
  return value;
}

async function consultarPreciosEspeciales(signal?: AbortSignal): Promise<PrecioEspecial[]> {
  const res = await fetch("/api/precios-especiales", {
    cache: "no-store",
    signal,
  });
  const json = await res.json();
  if (!res.ok || json?.success !== true || json?.source !== "supabase") {
    throw new Error(json?.error || "No se pudieron consultar los precios especiales");
  }
  if (
    !Array.isArray(json.data) ||
    json.count !== json.data.length ||
    typeof json.ultimaSincronizacion !== "string" ||
    !Number.isFinite(Date.parse(json.ultimaSincronizacion))
  ) {
    throw new Error("Respuesta de precios especiales incompleta");
  }

  return json.data.map((p: any): PrecioEspecial => {
    if (
      !p ||
      typeof p.codigoSN !== "string" || !p.codigoSN.trim() ||
      typeof p.articulo !== "string" || !p.articulo.trim() ||
      typeof p.precio !== "number" || !Number.isFinite(p.precio) ||
      typeof p.moneda !== "string" ||
      typeof p.validoSap !== "boolean" ||
      typeof p.tienePeriodos !== "boolean"
    ) {
      throw new Error("Registro de precio especial inválido");
    }
    return {
      codigoSN: normalizarCodigo(p.codigoSN),
      articulo: normalizarCodigo(p.articulo),
      precio: p.precio,
      fechaInicio: fechaSap(p.fechaInicio),
      vencimiento: fechaSap(p.vencimiento),
      moneda: p.moneda.trim().toUpperCase(),
      validoSap: p.validoSap,
      tienePeriodos: p.tienePeriodos,
    };
  });
}

type Line = {
  code: string;
  name: string;
  kilos: number;
  qty: number;
  priceBase: number;
  especialPrice: number;
  descuento: number;
  precioVenta: number;
  total: number;
  isEspecial: boolean;
  isBloqueado: boolean;
  bloqueoEspecial?: string;
};

type AdjuntoNV = {
  name: string;
  mime: string;
  base64: string;
  size: number;
};

/* ============================================================================
   [D] COMPONENTE PRINCIPAL
   ============================================================================ */
export default function NotaVentaPage() {
  /* ----- Estado: Cliente ----- */
  const [clients, setClients] = useState<Client[]>([]);
  const [clientName, setClientName] = useState("");
  const nombresClientes = useMemo(() => {
    const nombres = new Map<string, string>();
  
    clients.forEach((c) => {
      const clave = normalize(c.nombre);
  
      if (clave && !nombres.has(clave)) {
        nombres.set(clave, c.nombre);
      }
    });
  
    return Array.from(nombres.values()).sort(
      (a, b) => a.localeCompare(b, "es")
    );
  }, [clients]);
  
  const clientesDelNombre = clients.filter(
    (c) => normalize(c.nombre) === normalize(clientName)
  );
  
  const nombreConVariosRut =
    new Set(clientesDelNombre.map((c) => c.rut)).size > 1;
  const [clientRut, setClientRut] = useState("");
  const [ejecutivo, setEjecutivo] = useState("");
  const [clientCode, setClientCode] = useState("");
  // Estado informativo. La API de guardado decide el estado definitivo.
  const [estadoCredito, setEstadoCredito] = useState<"CONSULTANDO" | "LIBRE" | "RETENIDA" | "PENDIENTE_VALIDACION">("PENDIENTE_VALIDACION");
  const [resumenCredito, setResumenCredito] = useState<{ facturasVencidas: number; diasMaximoAtraso: number; saldosPorMoneda?: Record<string, number> } | null>(null);
  const [creditoConfirmado, setCreditoConfirmado] = useState(false);

  const [direccion, setDireccion] = useState("");
  const [comuna, setComuna] = useState("");
  const [ordenCompraCliente, setOrdenCompraCliente] = useState("");
  // Adjuntos de la NV (OC, respaldos, imágenes, etc.)
  // Se almacenan en un arreglo para permitir varios archivos
  // y para que nuevas selecciones se vayan sumando.
  const [adjuntos, setAdjuntos] = useState<AdjuntoNV[]>([]);
  const [adjuntoInputKey, setAdjuntoInputKey] = useState(0);
// 🟢 Detectar si se abrió desde el historial
const searchParams = useSearchParams();
const nvToOpen = searchParams.get("nv");
const nvToDuplicate = searchParams.get("duplicar");



  /* ----- Estado: Productos/Precios -----*/
  const [productos, setProductos] = useState<Product[]>([]);
  const [preciosEspeciales, setPreciosEspeciales] = useState<PrecioEspecial[]>([]);
  const [estadoPreciosEspeciales, setEstadoPreciosEspeciales] =
    useState<"cargando" | "listos" | "error">("cargando");
  const [lines, setLines] = useState<Line[]>([]);

  /* ----- Estado: Metadatos/UX ----- */
  const [listaSeleccionada, setListaSeleccionada] = useState<1 | 2 | 3>(1);
  // 🌎 Región seleccionada para determinar la lista base
const [region, setRegion] = useState<string>("RM");
  const [emailEjecutivo, setEmailEjecutivo] = useState("");
  const [comentarios, setComentarios] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [saveMsg, setSaveMsg] = useState("");
  const [saving, setSaving] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [procesado, setProcesado] = useState(false);
  const [numeroNV, setNumeroNV] = useState("");
  const [cargandoCorrelativo, setCargandoCorrelativo] = useState(true);

  // 🔒 Protecciones de envío.
  // procesandoRef evita doble clic en Guardar + PDF + Email.
  // grabandoRef evita doble clic en Grabar Documento.
  // saveRequestRef hace que dos intentos simultáneos compartan el MISMO POST.
  // nvGuardadaRef recuerda que esta NV ya quedó guardada correctamente en Sheets.
  const procesandoRef = useRef(false);
  const grabandoRef = useRef(false);
  const saveRequestRef = useRef<Promise<{ rows: number; yaGuardada: boolean }> | null>(null);
  const nvGuardadaRef = useRef("");

  /* ----- Helpers internos ----- */

  // 🔢 Obtiene y RESERVA el siguiente correlativo directamente en Apps Script.
  // Ya NO usa localStorage ni el CSV público del historial para generar números.
  async function obtenerSiguienteNumeroNV(correo: string): Promise<string> {
    const email = String(correo || "").toLowerCase().trim();

    if (!email) {
      throw new Error(
        "No se pudo obtener el correo del ejecutivo para generar el correlativo."
      );
    }

    const url =
      `/api/notas-ventas/correlativo?email=${encodeURIComponent(email)}` +
      `&_=${Date.now()}`;

    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: {
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
      },
    });

    const responseText = await res.text();

    let json: any = {};

    try {
      json = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new Error(
        `El servicio de correlativos no devolvió una respuesta JSON válida. HTTP ${res.status}`
      );
    }

    if (
      !res.ok ||
      json?.ok !== true ||
      json?.status !== "ok" ||
      !String(json?.numeroNV || "").trim()
    ) {
      throw new Error(
        json?.error ||
          json?.message ||
          "No se pudo obtener el siguiente correlativo de Nota de Venta."
      );
    }

    const nuevoNumero = String(json.numeroNV).trim();

    console.log("🔢 Correlativo NV reservado en Apps Script:", {
      email,
      ultimoEnSheet: json?.ultimoEnSheet,
      ultimoReservado: json?.ultimoReservado,
      siguienteCorrelativo: json?.siguienteCorrelativo,
      numeroNV: nuevoNumero,
      reservado: json?.reservado,
    });

    return nuevoNumero;
  }

  async function asignarSiguienteNumeroNV(correo: string) {
    setCargandoCorrelativo(true);
    setNumeroNV("");

    try {
      const nuevoNumero = await obtenerSiguienteNumeroNV(correo);

      nvGuardadaRef.current = "";
      saveRequestRef.current = null;
      setProcesado(false);
      setNumeroNV(nuevoNumero);

      return nuevoNumero;
    } finally {
      // Aunque la solicitud falle, dejamos de mostrar “Generando...”.
      // El error real lo maneja el flujo que llamó a esta función.
      setCargandoCorrelativo(false);
    }
  }

  /* ==========================================================================
     [E] EFECTOS: Inicialización y carga de datos
     ========================================================================== */
  // El número de NV se obtiene después de conocer el correo del ejecutivo.
  // Si se abre o duplica una NV desde historial, ese flujo administra el número.
  // Cargar la región utilizada anteriormente
useEffect(() => {
  if (typeof window === "undefined") return;

  const regionGuardada = window.localStorage.getItem("nv.region");

  if (regionGuardada) {
    setRegion(regionGuardada);
  }
}, []);

// Guardar la región cuando cambie
useEffect(() => {
  if (typeof window === "undefined") return;

  window.localStorage.setItem("nv.region", region);
}, [region]);

  // Consultar morosidad al seleccionar el código SAP del cliente.
  // Requiere GET /api/cobranzas/morosidad?codigoCliente=...
  useEffect(() => {
    setCreditoConfirmado(false);
    setResumenCredito(null);
    if (!clientCode.trim()) {
      setEstadoCredito("PENDIENTE_VALIDACION");
      return;
    }
    const controller = new AbortController();
    setEstadoCredito("CONSULTANDO");
    (async () => {
      try {
        const res = await fetch(`/api/cobranzas/morosidad?codigoCliente=${encodeURIComponent(clientCode.trim())}`, {
          cache: "no-store", signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok || json?.ok !== true || typeof json?.moroso !== "boolean") {
          throw new Error(json?.error || "No se pudo validar la morosidad");
        }
        if (controller.signal.aborted) return;
        setResumenCredito({
          facturasVencidas: Number(json.facturasVencidas || 0),
          diasMaximoAtraso: Number(json.diasMaximoAtraso || 0),
          saldosPorMoneda: json.saldosPorMoneda || {},
        });
        setEstadoCredito(json.moroso ? "RETENIDA" : "LIBRE");
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Error verificando morosidad:", error);
        setEstadoCredito("PENDIENTE_VALIDACION");
      }
    })();
    return () => controller.abort();
  }, [clientCode]);

  // Clientes (desde backend, filtrados por ejecutivo logueado)
useEffect(() => {
  (async () => {
    try {
      const res = await fetch("/api/clientes", { cache: "no-store" });
      const json = await res.json();

      if (!res.ok || !json.success) {
        throw new Error("No se pudieron cargar los clientes");
      }

      const list: Client[] = json.data.map((c: any) => ({
        nombre: c.cardname,
        rut: c.rut,
        ejecutivo: c.ejecutivo,
        codigo: c.cardcode,
        direccion: c.direccion,
        comuna: c.comuna ?? "",
      }));

      setClients(list);
    } catch (e: any) {
      console.error("❌ Error cargando clientes:", e);
      setErrorMsg("No se pudieron cargar los clientes asignados");
    }
  })();
}, []);


  // 🧭 Obtener correo del ejecutivo desde Supabase y generar correlativo real
useEffect(() => {
  (async () => {
    try {
      const supabase = createClientComponentClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      const email = String(session?.user?.email || "")
        .toLowerCase()
        .trim();

      if (!email) {
        throw new Error("No se encontró el correo del usuario autenticado.");
      }

      setEmailEjecutivo(email);

      /*
       * NV nueva normal:
       * reserva el siguiente correlativo directamente en Apps Script.
       *
       * Si viene ?nv= o ?duplicar=, el efecto de historial de abajo
       * se encarga de mantener o generar el número correspondiente.
       */
      if (!nvToOpen && !nvToDuplicate) {
        await asignarSiguienteNumeroNV(email);
      }
    } catch (err: any) {
      console.error("❌ Error al obtener sesión/correlativo NV:", err);

      if (!nvToOpen && !nvToDuplicate) {
        setNumeroNV("");
        setCargandoCorrelativo(false);
        setErrorMsg(
          err?.message ||
            "No se pudo obtener el correlativo de Nota de Venta."
        );
      }
    }
  })();
}, [nvToOpen, nvToDuplicate]);


 // 🧩 Cargar Nota de Venta (Abrir o Duplicar) desde el historial
useEffect(() => {
  const params = new URLSearchParams(window.location.search);
  const nvToDuplicate = params.get("duplicar");
  const nvToOpen = params.get("nv");
  const emailFromUrl = (params.get("email") || "").toLowerCase().trim();

  const numeroNV = nvToDuplicate || nvToOpen;
  if (!numeroNV) return;

  (async () => {
    try {
      // 🔹 Trae solo la NV solicitada filtrada también por correo
      const url = `/api/historial-notaventa?nv=${encodeURIComponent(numeroNV)}${
        emailFromUrl ? `&email=${encodeURIComponent(emailFromUrl)}` : ""
      }`;

      const res = await fetch(url);
      const json = await res.json();

      if (!json.ok || !json.data?.length) {
        throw new Error("No se encontró la Nota de Venta solicitada");
      }

      const cabecera = json.data[0];

      // Los adjuntos del formulario actual no deben arrastrarse
      // al abrir o duplicar otra Nota de Venta.
      setAdjuntos([]);
      setAdjuntoInputKey((actual) => actual + 1);

      // 🧾 Completar cabecera
      setClientName(cabecera.cliente || "");
      setClientRut(cabecera.rut || "");
      setEjecutivo(cabecera.ejecutivo || "");
      setEmailEjecutivo(cabecera.correoEjecutivo || "");
      setDireccion(cabecera.direccion || "");
      setComentarios(
        nvToDuplicate
          ? `Copia de ${cabecera.numeroNV}`
          : cabecera.comentarios || ""
      );
      setComuna("");

      // 🧩 Si es duplicado, obtener un NUEVO correlativo real del ejecutivo.
      // Si solo se está abriendo una NV, mantener su número original.
      if (nvToDuplicate) {
        const correoParaCorrelativo = String(
          cabecera.correoEjecutivo || emailFromUrl || ""
        )
          .toLowerCase()
          .trim();

        if (!correoParaCorrelativo) {
          throw new Error(
            "No se encontró el correo del ejecutivo para generar el nuevo correlativo."
          );
        }

        setEmailEjecutivo(correoParaCorrelativo);
        await asignarSiguienteNumeroNV(correoParaCorrelativo);
      } else {
        setNumeroNV(cabecera.numeroNV);
        setCargandoCorrelativo(false);
        nvGuardadaRef.current = "";
        saveRequestRef.current = null;
      }

      // ⚙️ Cargar líneas de productos
      const nuevasLineas = (cabecera.items || []).map((item: any) => ({
        code: item.codigo || "",
        name: item.descripcion || "",
        kilos: Number(item.kilos || 1),
        qty: Number(item.cantidad || 0),
        priceBase: Number(item.precioBase || 0),
        especialPrice: 0,
        descuento: Number(item.descuento || 0),
        precioVenta: Number(item.precioVenta || 0),
        total:
          Number(item.totalItem || 0) ||
          Number(item.cantidad || 0) * Number(item.precioVenta || 0),
        isEspecial: false,
        isBloqueado: false,
      }));

      setLines(nuevasLineas);

      // 🔔 Mensajes visuales
      if (nvToDuplicate) {
        alert(`✨ Estás duplicando la Nota de Venta ${cabecera.numeroNV}`);
      } else {
        alert(`👀 Estás visualizando la Nota de Venta ${cabecera.numeroNV}`);
      }

      if (nuevasLineas.length === 0) {
        console.warn("⚠️ Nota de Venta sin ítems asociados:", cabecera.numeroNV);
        alert("Esta Nota no tiene ítems guardados en el sheet.");
      }
    } catch (err) {
      console.error("❌ Error cargando Nota de Venta:", err);
      setCargandoCorrelativo(false);
      alert("No se pudo cargar la Nota de Venta solicitada.");
    }
  })();
}, []);


  // Productos: carga de lista de precios según región
useEffect(() => {
  (async () => {
    try {
      const { id, gid } = normalizeGoogleSheetUrl(
        "https://docs.google.com/spreadsheets/d/1UXVAxwzg-Kh7AWCPnPbxbEpzXnRPR2pDBKrRUFNZKZo/edit?gid=0#gid=0"
      );

      if (!id) return;

      const rows = await loadSheetSmart(id, gid, "Productos");

      if (!rows.length) {
        throw new Error(
          "No se encontraron productos en la hoja Catalog."
        );
      }

      // Normaliza tildes, mayúsculas, espacios y caracteres especiales
      const normalizeText = (txt: string) =>
        String(txt || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]/g, "")
          .trim();

      const regionMap: Record<string, string> = {
        RM: "Región Metropolitana",
        I: "Iquique",
        II: "Antofagasta",
        III: "Atacama",
        IV: "Coquimbo",
        V: "Valparaíso",
        VI: "O'Higgins",
        VII: "Maule",
        VIII: "Biobío",
        IX: "Araucanía",
        X: "Los Lagos",
        XI: "Chiloe",
        XIV: "Los Ríos",
        XV: "Arica y Parinacota",
      };

      const selectedName =
        regionMap[region] || "Región Metropolitana";

      const normalizedRegion = normalizeText(selectedName);

      const headers = Object.keys(rows[0] || {});
      let matchHeader = "";
      console.log("COLUMNAS DEL SHEET:", headers);

      // Buscar la columna que corresponde a la región
      for (const header of headers) {
        if (normalizeText(header).includes(normalizedRegion)) {
          matchHeader = header;
          break;
        }
      }

      console.log(
        "🗺️ Región seleccionada:",
        region,
        "→ columna detectada:",
        matchHeader || "(no encontrada)"
      );

      const list: Product[] = rows
        .map((r) => {
          const basePrice = num(
            (r as any).price_list ??
              (r as any)["Precio Lista"] ??
              (r as any).Precio ??
              0
          );
          console.log("Primer registro:", rows[0]);

          const regionalPrice = matchHeader
            ? num((r as any)[matchHeader] ?? 0)
            : 0;

          return {
            code: String(
              (r as any).code ??
                (r as any).Codigo ??
                ""
            ).trim(),

            name: String(
              (r as any).name ??
                (r as any).Producto ??
                ""
            ).trim(),

            // Utiliza el regional; si está vacío o en cero, usa price_list
            price_list:
              regionalPrice > 0
                ? Number(regionalPrice.toFixed(2))
                : Number(basePrice.toFixed(2)),

            kilos: num((r as any).kilos ?? 1),
          };
        })
        .filter((p) => p.code);

      setProductos(list);

      /*
       * Si el usuario cambia la región cuando ya agregó productos,
       * actualiza también las líneas existentes.
       */
      setLines((oldLines) =>
        oldLines.map((line) => {
          if (!line.code) return line;

          const productoRegional = list.find(
            (producto) => producto.code === line.code
          );

          if (!productoRegional) return line;

          const lineaActualizada: Line = {
            ...line,
            priceBase: productoRegional.price_list,
            kilos: productoRegional.kilos || line.kilos || 1,

            /*
             * Obliga a recalcular el precio normal según la nueva región.
             * Los precios especiales se volverán a aplicar después.
             */
            precioVenta: line.isEspecial
              ? line.precioVenta
              : 0,

            descuento: line.isEspecial
              ? 0
              : line.descuento,
          };

          return applyEspecial(lineaActualizada);
        })
      );

      if (matchHeader) {
        console.log(
          `💰 Lista regional cargada: ${selectedName}`
        );
      } else {
        console.warn(
          `⚠️ No se encontró la columna "${selectedName}". Se utilizará price_list.`
        );
      }
    } catch (e: any) {
      console.error(
        "❌ Error cargando productos regionales:",
        e
      );

      setErrorMsg(
        `Productos: ${e?.message || "No se pudieron cargar"}`
      );
    }
  })();
}, [region]);

// Precios especiales: SAP SQL -> Supabase -> API interna autenticada.
useEffect(() => {
  const controller = new AbortController();
  (async () => {
    try {
      const list = await consultarPreciosEspeciales(controller.signal);
      if (controller.signal.aborted) return;
      setPreciosEspeciales(list);
      setEstadoPreciosEspeciales("listos");
      console.log("✅ Precios especiales cargados desde Supabase:", list.length);
    } catch (e) {
      if (controller.signal.aborted) return;
      console.error("❌ Error cargando precios especiales:", e);
      setEstadoPreciosEspeciales("error");
    }
  })();
  return () => controller.abort();
}, []);

  /* ==========================================================================
     [F] LÓGICA DE PRECIOS
     ========================================================================== */
  function precioListaDesdeBase(baseLista1: number, lista: 1 | 2 | 3) {
    if (lista === 1) return baseLista1;
    if (lista === 2) return baseLista1 * 0.97; // -3%
    return baseLista1 * 0.97 * 0.97;           // -3% adicional
  }
  function precioBaseSegunLista(row: Line) {
    let base = row.priceBase;
    if ((row.code || "").toUpperCase().startsWith("PT")) {
      base = precioListaDesdeBase(row.priceBase, listaSeleccionada);
    }
    return base;
  }
  function computeLine(row: Line): Line {
    const out = { ...row };

    if (out.isBloqueado) {
      out.precioVenta = 0;
      out.total = 0;
      return out;
    }
  
  
    if (out.isEspecial && out.especialPrice > 0) {
      out.descuento = 0;
      out.precioVenta = Number(out.especialPrice.toFixed(2));
    } else {
      const base = precioBaseSegunLista(out);
    
      if (out.precioVenta && out.precioVenta > 0) {
        out.precioVenta = Number(out.precioVenta.toFixed(2));
    
        const descCalc =
          base > 0 ? ((base - out.precioVenta) / base) * 100 : 0;
    
        out.descuento =
          Math.round(clamp(descCalc, -20, 20) * 100) / 100;
      } else {
        const desc = clamp(num(out.descuento), -20, 20);
    
        out.precioVenta = Number(
          (base * (1 - desc / 100)).toFixed(2)
        );
    
        out.descuento =
          Math.round(desc * 100) / 100;
      }
    }

    const precioPresentacion = out.precioVenta * (num(out.kilos) || 1);
    out.total = precioPresentacion * (num(out.qty) || 0);
    return out;
  }
  // Aplica precios por CardCode exacto (cada sucursal conserva su código)
  // y por artículo. No se toman precios de otra sucursal del mismo RUT.
  function applyEspecial(
    row: Line,
    lista: PrecioEspecial[] = preciosEspeciales,
    hoy: string = fechaHoyChile()
  ): Line {
    const out: Line = {
      ...row,
      isEspecial: false,
      isBloqueado: false,
      especialPrice: 0,
      bloqueoEspecial: undefined,
    };

    // No arrastrar el precio especial anterior al cambiar de cliente/artículo
    // o cuando SAP elimina el precio especial.
    if (row.isEspecial || row.isBloqueado) {
      out.precioVenta = 0;
      out.descuento = 0;
    }

    if (!clientCode || !out.code) return computeLine(out);

    const matches = lista.filter(
      (p) =>
        p.codigoSN === normalizarCodigo(clientCode) &&
        p.articulo === normalizarCodigo(out.code)
    );

    if (!matches.length) return computeLine(out);

    const bloquear = (motivo: string): Line => {
      out.isBloqueado = true;
      out.bloqueoEspecial = motivo;
      out.precioVenta = 0;
      out.total = 0;
      return computeLine(out);
    };

    if (matches.length !== 1) return bloquear("Precio especial duplicado: requiere revisión");

    const pe = matches[0];
    if (!pe.validoSap) return bloquear("Precio especial no habilitado en SAP");
    if (pe.moneda !== "$" && pe.moneda !== "CLP") {
      return bloquear("Moneda de precio especial no admitida");
    }
    if (pe.tienePeriodos) return bloquear("Precio especial con períodos: requiere revisión");
    if (pe.precio <= 0 || Number(pe.precio.toFixed(2)) <= 0) {
      return bloquear("Precio especial inválido: requiere revisión");
    }
    if (pe.fechaInicio && pe.vencimiento && pe.fechaInicio > pe.vencimiento) {
      return bloquear("Fechas de precio especial inconsistentes");
    }
    if (pe.vencimiento && pe.vencimiento < hoy) {
      return bloquear("Precio especial vencido");
    }
    // Si comienza en el futuro, todavía corresponde usar la lista normal.
    if (pe.fechaInicio && pe.fechaInicio > hoy) return computeLine(out);

    // Una fecha de vencimiento vacía es válida indefinidamente
    // mientras SAP mantenga habilitado el precio especial.
    out.isEspecial = true;
    out.especialPrice = Number(pe.precio.toFixed(2));
    out.descuento = 0;
    return computeLine(out);
  }

  /* ==========================================================================
   [G] MANEJO DE LÍNEAS
   ========================================================================== */
  function addLine() {
    setLines((old) => [
      ...old,
      {
        code: "",
        name: "",
        kilos: 1,
        qty: 1,
        priceBase: 0,
        especialPrice: 0,
        descuento: 0,
        precioVenta: 0,
        total: 0,
        isEspecial: false,
        isBloqueado: false,
      },
    ]);
  }
  function rmLine(i: number) {
    setLines((old) => old.filter((_, idx) => idx !== i));
  }
  function fillFromCode(i: number, code: string) {
    const prod = productos.find((p) => p.code === code);
    if (!prod) return;
  
    setLines((old) => {
      const n = [...old];
      const base: Line =
        n[i] ??
        {
          code: "",
          name: "",
          kilos: 1,
          qty: 1,
          priceBase: 0,
          especialPrice: 0,
          descuento: 0,
          precioVenta: 0,
          total: 0,
          isEspecial: false,
          isBloqueado: false,
        };
  
      const row: Line = {
        ...base,
        code: prod.code,
        name: prod.name,
        kilos: prod.kilos || 1,
        priceBase: prod.price_list || 0,
      };
  
      n[i] = applyEspecial(row); // 👈 aplica precio especial / bloqueo
      return n;
    });
  }
  
  
  function updateLine(i: number, field: keyof Line, value: unknown) {
    setLines((old) => {
      const n = [...old];
      const current = n[i];
      if (!current) return old;
  
      const row: Line = { ...current };
  
      // ===========================================================
      // Caso: se modifica el precio de venta
      // ===========================================================
      if (field === "precioVenta") {
        if (value === "" || value === undefined) {
          row.precioVenta = 0;
          row.descuento = 0;
        } else {
          const pv = Number(num(value).toFixed(2));
          const base = precioBaseSegunLista(row);
          const descCalc = base > 0 ? ((base - pv) / base) * 100 : 0;
  
          // 🚫 Si el precio ingresado genera descuento > 20%, no permitirlo
          if (descCalc > 24.727) {
            alert(
              `❌ Precio inferior al 80% del precio base.\n\n` +
                `Precio base: ${money(base)}\n` +
                `Digitado: ${money(pv)}\n\n` +
                `El descuento calculado sería ${descCalc.toFixed(
                  2
                )}%, lo que supera el máximo permitido (20%).\n\n` +
                `El precio será restablecido al valor base.`
            );
            row.precioVenta = Number(base.toFixed(2));
            row.descuento = 0;
          } else {
            row.precioVenta = pv;
            row.descuento = Math.round(clamp(descCalc, -20, 24.727) * 100) / 100;
          }
        }
      }
  
      // ===========================================================
      // Caso: cualquier otro campo (kg, cantidad, descuento, etc.)
      // ===========================================================
      else {
        (row as any)[field] = value as any;
        row.kilos = num(row.kilos) || 1;
        row.qty = num(row.qty) || 0;
        row.priceBase = num(row.priceBase) || 0;
        row.especialPrice = num(row.especialPrice) || 0;
  
        // Limita descuento manual dentro del rango permitido
        row.descuento = row.isEspecial
          ? 0
          : Math.round(clamp(num(row.descuento), -20, 24.727) * 100) / 100;
  
        // Si cambia el % descuento, recalcula precio de venta
        if (field === "descuento") {
          const base = precioBaseSegunLista(row);
          row.precioVenta = Number(
            (base * (1 - row.descuento / 100)).toFixed(2)
          );
        }
      
      }
      // Recalcular totales
      n[i] = computeLine(row);
      return n;
    });
  }
  
  // Recalcula al cambiar lista
  useEffect(() => {
    setLines((old) => old.map((r) => computeLine(r)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listaSeleccionada]);

  // Reaplica precio especial / bloqueo al cambiar cliente o la lista de especiales
useEffect(() => {
  if (estadoPreciosEspeciales !== "listos") return;
  const hoy = fechaHoyChile();
  setLines((old) => old.map((r) => (r.code ? applyEspecial(r, preciosEspeciales, hoy) : r)));
}, [clientCode, preciosEspeciales, estadoPreciosEspeciales]);


 const subtotal = useMemo(
  () => lines.reduce((sum, r) => sum + (Number.isFinite(r.total) ? r.total : 0), 0),
  [lines]
);

  // =========================================================================
  // GUARDADO ÚNICO EN SHEETS
  // Ambos botones usan esta misma función. Así garantizamos que la NV se
  // guarde una sola vez y quede disponible para la integración con SAP.
  // =========================================================================
  function construirPayloadNV() {
    const fecha = new Date().toLocaleDateString("es-CL");

    return lines.map((item) => ({
      numeroNV,
      fecha,
      fechaEntrega: calcularFechaEntrega(),
      ordenCompraCliente,
      region,
      cliente: clientName,
      rut: clientRut,
      codigoCliente: clientCode,
      ejecutivo,
      direccionDespacho: direccion,
      comuna,
      correoEjecutivo: emailEjecutivo,
      comentarios,
      subtotal,
      total: subtotal,
      codigo: item.code,
      descripcion: item.name,
      kilos: item.kilos,
      cantidad: item.qty,
      precioBase: Number((item.priceBase || 0).toFixed(2)),
      descuento: item.isEspecial ? 0 : item.descuento,
      precioVenta: Number((item.precioVenta || 0).toFixed(2)),
      precioPresentacion: Number(
        ((item.precioVenta || 0) * (item.kilos || 1)).toFixed(2)
      ),
      totalItem: Number((item.total || 0).toFixed(2)),
      especialVigente: !!item.isEspecial,
      especialBloqueado: !!item.isBloqueado,
      // Valores informativos: /api/save-to-sheets DEBE recalcularlos en el servidor.
      integrarSAP: estadoCredito === "LIBRE" ? "SI" : "NO",
      estadoCobranza: estadoCredito === "LIBRE" ? "LIBRE" : estadoCredito === "RETENIDA" ? "RETENIDA" : "PENDIENTE_VALIDACION",
    }));
  }

  async function guardarNvEnSheets(): Promise<{ rows: number; yaGuardada: boolean }> {
    const claveNV = `${String(numeroNV || "").trim()}__${normalize(ejecutivo || "")}`;

    if (!String(numeroNV || "").trim()) {
      throw new Error("No se ha generado el número de Nota de Venta.");
    }

    // Si esta misma NV ya se guardó exitosamente durante esta sesión,
    // no volvemos a crear filas. PDF/correo pueden continuar normalmente.
    if (nvGuardadaRef.current === claveNV) {
      console.log("✅ NV ya guardada en Sheets. Se omite un segundo POST:", claveNV);
      return { rows: lines.length, yaGuardada: true };
    }

    // Si ya existe un POST en curso, los dos procesos esperan la MISMA petición.
    if (saveRequestRef.current) {
      console.log("⏳ Ya existe un guardado en curso. Esperando el mismo POST...");
      return await saveRequestRef.current;
    }

    if (estadoCredito === "CONSULTANDO") {
      throw new Error("Espera a que termine la consulta de morosidad del cliente.");
    }
    if (estadoCredito === "RETENIDA" && !creditoConfirmado) {
      const continuar = window.confirm(
        `CLIENTE CON FACTURAS VENCIDAS\n\n` +
        `Cuotas vencidas: ${resumenCredito?.facturasVencidas ?? "—"}\n` +
        `Máximo atraso: ${resumenCredito?.diasMaximoAtraso ?? "—"} días\n\n` +
        `La Nota de Venta se guardará RETENIDA y NO se integrará a SAP hasta autorización de Cobranzas.\n\n¿Desea continuar?`
      );
      if (!continuar) throw new Error("Guardado cancelado por el usuario.");
      setCreditoConfirmado(true);
    }

    const payload = construirPayloadNV();

    if (!payload.length) {
      throw new Error("Agrega al menos un ítem antes de guardar.");
    }

    console.log("PAYLOAD NV A SHEETS:", payload);

    const request = (async () => {
      // Verifica de nuevo en Supabase justo antes de guardar (ambos botones).
      // Si cambió el precio, se actualiza la pantalla pero NO se graba la NV
      // hasta que el ejecutivo revise los valores y confirme otra vez.
      if (estadoPreciosEspeciales === "cargando") {
        throw new Error("Espera a que termine la carga de precios especiales.");
      }

      let preciosActuales: PrecioEspecial[];
      try {
        preciosActuales = await consultarPreciosEspeciales();
      } catch (e) {
        setEstadoPreciosEspeciales("error");
        const detalle = e instanceof Error ? e.message : String(e);
        throw new Error("No se puede guardar sin validar los precios especiales: " + detalle);
      }

      const hoy = fechaHoyChile();
      const lineasVerificadas = lines.map((r) =>
        r.code ? applyEspecial(r, preciosActuales, hoy) : r
      );
      const cambiaron = lineasVerificadas.some((r, i) => {
        const anterior = lines[i];
        return (
          r.isEspecial !== anterior.isEspecial ||
          r.isBloqueado !== anterior.isBloqueado ||
          r.bloqueoEspecial !== anterior.bloqueoEspecial ||
          r.especialPrice !== anterior.especialPrice ||
          r.precioVenta !== anterior.precioVenta ||
          r.descuento !== anterior.descuento ||
          r.total !== anterior.total
        );
      });

      if (JSON.stringify(preciosActuales) !== JSON.stringify(preciosEspeciales)) {
        setPreciosEspeciales(preciosActuales);
      }
      setEstadoPreciosEspeciales("listos");

      if (cambiaron) {
        // Reaplicar sobre el estado actual sin perder las ediciones de la UI.
        setLines((actuales) => actuales.map((r) =>
          r.code ? applyEspecial(r, preciosActuales, hoy) : r
        ));
      }

      const bloqueadas = lineasVerificadas.filter((r) => r.isBloqueado);
      if (bloqueadas.length) {
        throw new Error(
          "No se puede guardar: " +
          bloqueadas.map((r) => `${r.code}: ${r.bloqueoEspecial || "precio especial no autorizado"}`).join("; ")
        );
      }
      if (cambiaron) {
        throw new Error("Se actualizaron los precios de la Nota de Venta. Revisa los valores y vuelve a guardar.");
      }

      const res = await fetch("/api/save-to-sheets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const responseText = await res.text();
      let json: any = {};

      try {
        json = responseText ? JSON.parse(responseText) : {};
      } catch {
        throw new Error(
          `La API no devolvió una respuesta JSON válida. HTTP ${res.status}`
        );
      }

      console.log("RESPUESTA SAVE-TO-SHEETS:", {
        numeroNV,
        status: res.status,
        okHttp: res.ok,
        respuesta: json,
      });

      if (!res.ok || json?.status !== "ok" || json?.error) {
        throw new Error(
          json?.error ||
            json?.message ||
            `Error al guardar en Google Sheets. HTTP ${res.status}`
        );
      }

      const rows = Number(json?.rows ?? payload.length) || payload.length;

      // Solo marcamos como guardada DESPUÉS de recibir confirmación exitosa.
      nvGuardadaRef.current = claveNV;

      setSaveMsg(
        `✅ Nota de Venta ${numeroNV} guardada en Google Sheets con ${rows} ítem(s).`
      );

      return { rows, yaGuardada: false };
    })();

    saveRequestRef.current = request;

    try {
      return await request;
    } finally {
      saveRequestRef.current = null;
    }
  }

  /* ==========================================================================
     [H] CLIENTE: eventos
     ========================================================================== */
     function handleNombreChange(val: string) {
      setClientName(val);
    
      const coincidencias = clients.filter(
        (c) => normalize(c.nombre) === normalize(val)
      );
    
      const ruts = new Set(coincidencias.map((c) => c.rut));
      const ejecutivos = new Set(
        coincidencias.map((c) => c.ejecutivo)
      );
    
      setClientRut(
        ruts.size === 1 ? coincidencias[0].rut : ""
      );
    
      setEjecutivo(
        ejecutivos.size === 1
          ? coincidencias[0].ejecutivo
          : ""
      );
    
      setClientCode("");
      setDireccion("");
      setComuna("");
    }
    
    function handleCodigoChange(val: string) {
      setClientCode(val);
    
      const row = clientesDelNombre.find(
        (c) => c.codigo === val
      );
    
      setClientRut(row?.rut || "");
      setEjecutivo(row?.ejecutivo || "");
      setDireccion(row?.direccion || "");
      setComuna(row?.comuna || "");
    }

  /* ==========================================================================
     [I] ACCIONES (limpiar/imprimir/guardar+pdf+email)
     ========================================================================== */

  async function agregarAdjuntos(files: FileList | null) {
    const seleccionados = Array.from(files || []);

    if (!seleccionados.length) return;

    try {
      const nuevosAdjuntos = await Promise.all(
        seleccionados.map(async (file) => {
          const { base64, mime } = await fileToBase64(file);

          return {
            name: file.name,
            mime,
            base64,
            size: file.size,
          };
        })
      );

      setAdjuntos((actuales) => {
        // Evita agregar dos veces exactamente el mismo archivo
        // en selecciones sucesivas.
        const existentes = new Set(
          actuales.map(
            (archivo) =>
              `${archivo.name}|${archivo.size}|${archivo.mime}`
          )
        );

        const nuevosSinDuplicar = nuevosAdjuntos.filter(
          (archivo) =>
            !existentes.has(
              `${archivo.name}|${archivo.size}|${archivo.mime}`
            )
        );

        return [...actuales, ...nuevosSinDuplicar];
      });
    } catch (error) {
      console.error("❌ Error cargando adjuntos:", error);
      alert("No se pudieron cargar uno o más archivos adjuntos.");
    }
  }

  function eliminarAdjunto(index: number) {
    setAdjuntos((actuales) =>
      actuales.filter((_, i) => i !== index)
    );
  }

  async function limpiarTodo() {
    const correoActual = String(emailEjecutivo || "")
      .toLowerCase()
      .trim();

    setClientName("");
    setClientRut("");
    setClientCode("");
    setEjecutivo("");
    setDireccion("");
    setComuna("");
    setOrdenCompraCliente("");
    setComentarios("");
    setLines([]);
    setErrorMsg("");
    setNumeroNV("");
    setCargandoCorrelativo(true);
    setListaSeleccionada(1);
    setRegion("RM");
    setSaveMsg("");
    setProcesado(false);
    nvGuardadaRef.current = "";
    saveRequestRef.current = null;
    procesandoRef.current = false;
    grabandoRef.current = false;

    // La nueva NV debe comenzar sin documentos de la NV anterior.
    setAdjuntos([]);

    // Fuerza a React a crear un input file nuevo y limpio.
    setAdjuntoInputKey((actual) => actual + 1);

    try {
      /*
       * Conservamos el correo de la sesión y reservamos inmediatamente
       * el siguiente correlativo directamente en Apps Script.
       */
      if (!correoActual) {
        const supabase = createClientComponentClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        const emailSesion = String(session?.user?.email || "")
          .toLowerCase()
          .trim();

        if (!emailSesion) {
          throw new Error(
            "No se encontró el correo del ejecutivo para crear una nueva NV."
          );
        }

        setEmailEjecutivo(emailSesion);
        await asignarSiguienteNumeroNV(emailSesion);
      } else {
        setEmailEjecutivo(correoActual);
        await asignarSiguienteNumeroNV(correoActual);
      }
    } catch (err: any) {
      console.error("❌ Error generando nueva NV:", err);
      setNumeroNV("");
      setCargandoCorrelativo(false);
      setErrorMsg(
        err?.message ||
          "No se pudo obtener el siguiente correlativo de Nota de Venta."
      );
    }
  }
  function imprimir() {
    window.print();
  }

  // 🔻 Helper: genera y DESCARGA PDF desde #printArea y retorna base64 para adjuntar
  async function crearYDescargarPdfDesdePrintArea(): Promise<{ filename: string; base64: string }> {
    const input = document.getElementById("printArea") as HTMLElement | null;
    if (!input) throw new Error("No se encontró el contenedor #printArea");

    const canvas = await html2canvas(input, { scale: 2 });
    const imgData = canvas.toDataURL("image/png");

    const pdf = new jsPDF("p", "mm", "a4");
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();

    const imgWidth = pageWidth;
    const imgHeight = (canvas.height * imgWidth) / canvas.width;

    let heightLeft = imgHeight;
    let position = 0;

    pdf.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
    heightLeft -= pageHeight;

    while (heightLeft > 0) {
      position = heightLeft - imgHeight;
      pdf.addPage();
      pdf.addImage(imgData, "PNG", 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;
    }

    const filename = `Nota_Venta_${numeroNV || "sin_numero"}.pdf`;
    // Descargar local
    pdf.save(filename);
    // Devolver base64 (sin encabezado data:)
    const base64 = pdf.output("datauristring").split(",")[1];
    return { filename, base64 };
  }

  // 🔹 Botón único: guarda → genera PDF → envía email
async function guardarPdfYEnviar() {
  // 🔒 Bloqueo inmediato: evita dos ejecuciones simultáneas.
  if (procesandoRef.current) {
    console.warn(
      "⛔ guardarPdfYEnviar bloqueado: ya hay una operación en curso."
    );
    return;
  }

  procesandoRef.current = true;
  setProcesando(true);
  setErrorMsg("");
  setSaveMsg("");

  try {
       // 1. Validaciones básicas
if (!clientName || !clientRut || !clientCode) {
  throw new Error("Faltan datos del cliente (Nombre, RUT y Código Cliente).");
}
if (!String(numeroNV || "").trim()) {
  throw new Error(
    "No se generó el número de Nota de Venta. Recarga la página e inténtalo nuevamente."
  );
}
if (!numeroNV?.trim()) {
  throw new Error(
    "No se ha generado el número de Nota de Venta. Intenta nuevamente."
  );
}
if (lines.length === 0) {
  throw new Error("Agrega al menos un ítem antes de guardar.");
}

// 🚨 NUEVA VALIDACIÓN: Descuentos superiores al 20%
const descuentosInvalidos = lines.filter((l) => l.descuento > 20);
if (descuentosInvalidos.length > 0) {
  const detalle = descuentosInvalidos
    .map(
      (l) =>
        `• ${l.code} (${l.name}) — Descuento ${l.descuento.toFixed(2)}%`
    )
    .join("\n");
  throw new Error(
    `❌ No se puede generar la Nota de Venta.\n\nHay ${descuentosInvalidos.length
    } ítem(s) con descuento superior al 20%:\n\n${detalle}\n\nCorrige los precios antes de continuar.`
  );
}


    // 2) GUARDAR en Google Sheets.
    // Esta es la confirmación necesaria para que la NV quede disponible
    // para la integración con SAP.
    const fecha = new Date().toLocaleDateString("es-CL");

    setSaving(true);
    try {
      await guardarNvEnSheets();
    } finally {
      setSaving(false);
    }

    // 3) Generar PDF bonito
    const { filename, base64 } = generarPdfNotaVenta({
      numeroNV,
      fecha,
      cliente: {
        nombre: clientName,
        rut: clientRut,
        codigo: clientCode,
        ejecutivo,
        direccion,
        comuna,
        fechaEntrega: calcularFechaEntrega(),
        ordenCompraCliente,
      },
      productos: lines.map((item) => ({
        codigo: item.code,
        descripcion: item.name,
        kilos: item.kilos,
        cantidad: item.qty,
      
        precioBase: Number((item.priceBase || 0).toFixed(2)),
        precioVenta: Number((item.precioVenta || 0).toFixed(2)),
        precioPresentacion: Number(
          ((item.precioVenta || 0) * (item.kilos || 1)).toFixed(2)
        ),
        total: Number((item.total || 0).toFixed(2)),
      })),
      comentarios,
    });

    // 4) Enviar correo (SIEMPRE a SAC, CC ejecutivo)
    const subject = `Nota de Venta ${numeroNV}— ${clientName}`;
    // a quién se responde al “Responder”
    const replyTo = (emailEjecutivo || "").trim() || undefined;

    // nombre visible del remitente (el email sigue siendo no-reply@)
    const fromName = `${(ejecutivo || "Spartan").trim()} — ${numeroNV}`;
    const message = `
      <p>Se ha generado una Nota de Venta.</p>
      <ul>
        <li><b>Número:</b> ${numeroNV}</li>
        <li><b>Cliente:</b> ${clientName}</li>
        <li><b>RUT:</b> ${clientRut}</li>
        <li><b>Total:</b> ${subtotal.toLocaleString("es-CL", {
          style: "currency",
          currency: "CLP",
        })}</li>
      </ul>
    `;

    // 4) Preparar adjuntos:
    //    PDF generado de la NV + todos los documentos seleccionados.
    const attachments = [
      { filename, content: base64 },
      ...adjuntos.map((archivo) => ({
        filename: archivo.name,
        content: archivo.base64,
      })),
    ];


const resMail = await fetch("/api/send-notaventa", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    subject,
    message,
    cc: emailEjecutivo || undefined,
    attachments, // 👈 ahora plural
    replyTo,                  // 👈 nuevo
    fromName,                 // 👈 nuevo
               
  }),
});


    if (!resMail.ok) {
      const errText = await resMail.text();
      throw new Error(`Error al enviar correo: ${errText || resMail.status}`);
    }

  } catch (e: any) {
    console.error("❌ Error en guardarPdfYEnviar:", e);
    setErrorMsg(e?.message || "Ocurrió un error inesperado.");

    // IMPORTANTE:
    // propagamos el error al botón para que NO marque la NV como procesada
    // ni muestre un mensaje falso de éxito.
    throw e;
  } finally {
    procesandoRef.current = false;
    setProcesando(false);
  }
}

      

  /* ==========================================================================
     [J] UI
     ========================================================================== */
  return (
    <>
      <div id="printArea" className="min-h-screen bg-white p-6 text-[12px]">
        {/* ===== ENCABEZADO ===== */}
        <header className="mb-4 flex items-center justify-between border-b pb-2">
          <div className="flex items-center gap-3">
            <img
              src="https://images.jumpseller.com/store/spartan-de-chile/store/logo/Spartan_Logo_-_copia.jpg?0"
              alt="Spartan"
              className="h-12 w-auto"
            />
            <h1 className="text-lg font-bold text-[#2B6CFF]">📝 Nota de Venta</h1>
          </div>
          <div className="text-[11px] bg-zinc-100 px-3 py-2 rounded text-right">
            <div>
              <b>N°</b> {cargandoCorrelativo ? "Generando..." : numeroNV || "—"}
            </div>
            <div>{new Date().toLocaleDateString("es-CL")}</div>
          </div>
        </header>

        {/* Mensajes globales */}
        {estadoPreciosEspeciales === "cargando" && (
          <div className="mb-3 rounded bg-blue-50 text-blue-700 px-3 py-2 text-sm border border-blue-200">
            Consultando precios especiales desde SAP…
          </div>
        )}
        {estadoPreciosEspeciales === "error" && (
          <div className="mb-3 rounded bg-red-50 text-red-700 px-3 py-2 text-sm border border-red-200">
            No se pudieron validar los precios especiales. Se volverán a consultar al intentar guardar.
          </div>
        )}
        {!!errorMsg && (
          <div className="mb-3 rounded bg-red-50 text-red-700 px-3 py-2 text-sm border border-red-200">
            {errorMsg}
          </div>
        )}
        {!!saveMsg && !errorMsg && (
          <div className="mb-3 rounded bg-green-50 text-green-700 px-3 py-2 text-sm border border-green-200">
            {saveMsg}
          </div>
        )}

        {/* 🟢 Aviso de contexto: desde Historial NV */}
{nvToOpen && (
  <div className="mb-3 text-blue-700 bg-blue-50 border border-blue-200 p-2 rounded text-sm">
    🔍 Estás visualizando la Nota de Venta <b>{nvToOpen}</b>
  </div>
)}

{nvToDuplicate && (
  <div className="mb-3 text-emerald-700 bg-emerald-50 border border-emerald-200 p-2 rounded text-sm">
    ✨ Estás duplicando la Nota de Venta <b>{nvToDuplicate}</b>
  </div>
)}


        {/* ===== CLIENTE ===== */}
        <section className="bg-white shadow p-4 rounded mb-4">
          <h2 className="font-semibold text-[#2B6CFF] mb-2">Cliente</h2>
          <div className="client-grid grid grid-cols-2 gap-2 text-[12px] print:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="font-medium">Nombre</span>
              <input
                className="w-full border rounded px-2 py-1"
                value={clientName}
                onChange={(e) => handleNombreChange(e.target.value)}
                list="clientesList"
              />
              <datalist id="clientesList">
  {nombresClientes.map((nombre) => (
    <option key={nombre} value={nombre} />
  ))}
</datalist>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium">RUT</span>
              <input className="w-full border rounded px-2 py-1" value={clientRut} readOnly />
            </label>

            <label className="flex flex-col gap-1">
  <span className="font-medium">Código Cliente</span>

  <select
    className="w-full border rounded px-2 py-1"
    value={clientCode}
    onChange={(e) => handleCodigoChange(e.target.value)}
  >
    <option value="">Seleccione…</option>

    {clientesDelNombre.map((c) => (
      <option key={c.codigo} value={c.codigo}>
        {c.codigo} — {c.direccion}
        {nombreConVariosRut ? ` — RUT: ${c.rut}` : ""}
      </option>
    ))}
  </select>
</label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Ejecutivo</span>
              <input className="w-full border rounded px-2 py-1" value={ejecutivo} readOnly />
            </label>

            <label className="flex flex-col gap-1 print:col-span-2">
              <span className="font-medium">Dirección de Despacho</span>
              <input className="w-full border rounded px-2 py-1" value={direccion} readOnly />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-medium">Comuna</span>
              <input
                className="w-full border rounded px-2 py-1"
                value={comuna}
                onChange={(e) => setComuna(e.target.value)}
              />
            </label>

            <label className="flex flex-col gap-1">
  <span className="font-medium">Fecha de entrega</span>
  <input
    className="w-full border rounded px-2 py-1 bg-gray-100"
    value={calcularFechaEntrega()}
    readOnly
  />
</label>

<label className="flex flex-col gap-1">
  <span className="font-medium">N° Orden de Compra Cliente</span>
  <input
    className="w-full border rounded px-2 py-1"
    value={ordenCompraCliente}
    onChange={(e) => setOrdenCompraCliente(e.target.value)}
  />
</label>
          </div>
        </section>

        {/* Estado de integración visible, no editable por el ejecutivo */}
        {clientCode && (
          <section className="mb-4 rounded border border-zinc-300 p-3 text-sm print:hidden">
            <div className="font-semibold">Control de Cobranzas</div>
            <div>Código SAP: <b>{clientCode}</b></div>
            <div>Integrar SAP: <b>{estadoCredito === "LIBRE" ? "SI" : "NO"}</b></div>
            <div>Estado: <b>{estadoCredito === "CONSULTANDO" ? "CONSULTANDO..." : estadoCredito}</b></div>
            {estadoCredito === "RETENIDA" && (
              <div className="mt-1 text-red-700">
                Cliente con deuda vencida. La NV se guardará retenida para revisión de Cobranzas.
                {resumenCredito && ` Cuotas vencidas: ${resumenCredito.facturasVencidas}. Atraso máximo: ${resumenCredito.diasMaximoAtraso} días.`}
              </div>
            )}
            {estadoCredito === "PENDIENTE_VALIDACION" && (
              <div className="mt-1 text-amber-700">No se pudo confirmar el estado de deuda. La NV no debe integrarse automáticamente.</div>
            )}
          </section>
        )}

        {/* ===== PRODUCTOS ===== */}
        {/* ===== REGIÓN DE PRECIOS ===== */}
<section className="bg-white shadow p-4 rounded mb-4 print:hidden">
  <h2 className="font-semibold text-[#2B6CFF] mb-2">
    Región de la Nota de Venta
  </h2>

  <div className="flex flex-wrap items-center gap-3">
    <span className="font-medium text-sm">
      Lista regional:
    </span>

    <select
      value={region}
      onChange={(e) => setRegion(e.target.value)}
      className="border rounded px-2 py-1 text-sm"
    >
      <option value="RM">Región Metropolitana</option>
      <option value="I">Iquique</option>
      <option value="II">Antofagasta</option>
      <option value="III">Atacama</option>
      <option value="IV">Coquimbo</option>
      <option value="V">Valparaíso</option>
      <option value="VI">O’Higgins</option>
      <option value="VII">Maule</option>
      <option value="VIII">Biobío</option>
      <option value="IX">Araucanía</option>
      <option value="X">Los Lagos</option>
      <option value="XI">Chiloe</option>
      <option value="XIV">Los Ríos</option>
      <option value="XV">
        Arica y Parinacota
      </option>
    </select>

    <span className="text-xs text-zinc-500">
      La 1.ª, 2.ª y 3.ª lista se calcularán sobre
      el precio de esta región.
    </span>
  </div>
</section>
        <section className="bg-white shadow p-4 rounded mb-4">
          <div className="flex justify-between mb-2 items-center">
            <h2 className="font-semibold text-[#2B6CFF]">Productos</h2>

            <div className="flex gap-2 print:hidden">
              {[1, 2, 3].map((n) => (
                <button
                  key={n}
                  className={`px-2 py-1 rounded text-xs ${
                    listaSeleccionada === (n as 1 | 2 | 3) ? "bg-blue-500 text-white" : "bg-zinc-200"
                  }`}
                  onClick={() => setListaSeleccionada(n as 1 | 2 | 3)}
                >
                  {n}° Lista
                </button>
              ))}
              <button className="bg-green-500 px-2 py-1 text-xs text-white rounded" onClick={addLine}>
                + Ítem
              </button>
            </div>
          </div>

          <div className="overflow-x-auto print:overflow-visible">
            <table className="min-w-full text-[11px] border">
              <thead className="bg-zinc-100">
                <tr>
                  <th className="px-2 py-1 text-left" style={{ width: "80px" }}>
                    Código
                  </th>
                  <th className="px-2 py-1 text-left">Descripción</th>
                  <th className="px-2 py-1 text-right print:hidden" style={{ width: "70px" }}>
                    Kg
                  </th>
                  <th className="px-2 py-1 text-right" style={{ width: "80px" }}>
                    Cant
                  </th>
                  <th className="px-2 py-1 text-right print:hidden" style={{ width: "110px" }}>
                    Precio base
                  </th>
                  <th className="px-2 py-1 text-right print:hidden" style={{ width: "80px" }}>
                    % Desc
                  </th>
                  <th className="px-2 py-1 text-right" style={{ width: "110px" }}>
                    Precio venta
                  </th>
                  <th className="px-2 py-1 text-right" style={{ width: "130px" }}>
                    $ Presentación
                  </th>
                  <th className="px-2 py-1 text-right" style={{ width: "130px" }}>
                    Total
                  </th>
                  <th className="print:hidden" />
                </tr>
              </thead>

              <tbody>
                {lines.map((r, i) => {
                  const precioPresentacion = (r.precioVenta || 0) * (r.kilos || 1);
                  return (
                    <tr key={i} className="border-t align-middle">
                      {/* Código */}
                      <td className="px-2 py-1">
                        <input
                          className="w-24 border rounded px-1"
                          value={r.code}
                          onChange={(e) => updateLine(i, "code", e.target.value)}
                          onBlur={(e) => fillFromCode(i, e.target.value)}
                          list="productosList"
                        />
                        <datalist id="productosList">
                          {productos.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.code} — {p.name}
                            </option>
                          ))}
                        </datalist>

                        {r.isEspecial && !r.isBloqueado && (
                          <div className="text-[10px] text-emerald-700 mt-1 print:hidden">
                            ✅ Precio especial vigente
                          </div>
                        )}
                        {r.isBloqueado && (
                          <div className="text-[10px] text-red-600 mt-1 print:hidden">
                            ❌ {r.bloqueoEspecial || "Precio especial no autorizado"}
                          </div>
                        )}
                      </td>

                      {/* Descripción */}
                      <td className="px-2 py-1">
                        <div className="truncate print:whitespace-normal">{r.name}</div>
                      </td>

                     {/* Kg (solo pantalla, bloqueado) */}
<td className="px-2 py-1 text-right print:hidden">
  <input
    type="number"
    className="w-16 border rounded text-right bg-gray-100 cursor-not-allowed"
    value={r.kilos}
    readOnly
  />
</td>


                      {/* Cantidad */}
                      <td className="px-2 py-1 text-center">
                        <input
                          type="number"
                          className="w-16 border rounded text-right print:hidden"
                          value={r.qty}
                          onChange={(e) => updateLine(i, "qty", num(e.target.value))}
                          min={0}
                          step="any"
                        />
                        <span className="hidden print:inline">{r.qty}</span>
                      </td>

                      {/* Precio Base (solo pantalla) */}
                      <td className="px-2 py-1 text-right print:hidden">{money(r.priceBase)}</td>

                      {/* % Desc (solo pantalla) */}
                      <td className="px-2 py-1 text-right print:hidden">
                        <input
                          type="number"
                          className="w-16 border rounded text-right"
                          value={r.descuento}
                          onChange={(e) => updateLine(i, "descuento", num(e.target.value))}
                          disabled={r.isEspecial || r.isBloqueado}
                          min={-20}
                          max={20}
                          step="any"
                        />
                      </td>

                      {/* Precio venta $/kg (editable) */}
                      <td className="px-2 py-1 text-right">
                        <input
                          type="number"
                          min={0}
                          step={0.01}
                          className="w-28 rounded border px-2 py-1 text-right"
                          value={r.precioVenta === 0 ? "" : r.precioVenta}
                          onChange={(e) => {
                            const n = [...lines];
                            n[i].precioVenta = e.target.value === "" ? 0 : Number(e.target.value);
                            setLines(n);
                          }}
                          onBlur={(e) => {
                            updateLine(i, "precioVenta", e.target.value);
                          }}
                          disabled={r.isEspecial || r.isBloqueado}
                        />
                      </td>

                      {/* $ Presentación */}
                      <td className="px-2 py-1 text-right">{money(precioPresentacion)}</td>

                      {/* Total */}
                      <td className="px-2 py-1 text-right">{money(r.total)}</td>

                      {/* Acciones (solo pantalla) */}
                      <td className="px-2 py-1 print:hidden">
                        <button className="text-red-600 text-xs" onClick={() => rmLine(i)}>
                          Eliminar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {lines.length > 0 && (
                <>
                  <tfoot className="print:hidden">
                    <tr className="font-semibold bg-zinc-50">
                      <td colSpan={9} className="text-right px-2 py-1 border-t">
                        TOTAL
                      </td>
                      <td className="text-right px-2 py-1 border-t">{money(subtotal)}</td>
                    </tr>
                  </tfoot>

                  <tfoot className="hidden print:table-footer-group">
                    <tr className="font-semibold">
                      <td colSpan={5} className="text-right px-2 py-2" style={{ borderTop: "2px solid #000" }}>
                        TOTAL
                      </td>
                      <td className="text-right px-2 py-2" style={{ borderTop: "2px solid #000" }}>
                        {money(subtotal)}
                      </td>
                    </tr>
                  </tfoot>
                </>
              )}
            </table>
          </div>
        </section>

        {/* ===== ENVÍO Y COMENTARIOS ===== */}
        <section className="bg-white shadow p-4 rounded mb-4">
          <h2 className="font-semibold text-[#2B6CFF] mb-2">📧 Envío y Comentarios</h2>
          <div className="grid grid-cols-2 gap-2 text-[12px] print:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-medium">Correo Ejecutivo</span>
              <input
                type="email"
                className="w-full border rounded px-2 py-1"
                value={emailEjecutivo}
                onChange={(e) => setEmailEjecutivo(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">Comentarios</span>
              <input
                type="text"
                className="w-full border rounded px-2 py-1"
                value={comentarios}
                onChange={(e) => setComentarios(e.target.value)}
              />
            </label>
            <div className="flex flex-col gap-1 print:hidden">
              <span className="font-medium">
                Adjuntar documentos (OC del cliente, respaldos, etc.)
              </span>

              <input
                key={adjuntoInputKey}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png"
                className="w-full border rounded px-2 py-1"
                onChange={async (e) => {
                  const input = e.currentTarget;

                  await agregarAdjuntos(input.files);

                  // Se limpia solo el selector visual.
                  // Los archivos ya seleccionados permanecen en adjuntos[]
                  // y así el usuario puede volver a elegir más.
                  input.value = "";
                }}
              />

              <span className="text-xs text-zinc-500 mt-1">
                Puedes seleccionar varios archivos a la vez o agregarlos en distintas selecciones.
              </span>

              {adjuntos.length > 0 && (
                <div className="mt-2 space-y-2">
                  <div className="text-xs font-semibold text-zinc-600">
                    Adjuntos seleccionados: {adjuntos.length}
                  </div>

                  {adjuntos.map((archivo, index) => (
                    <div
                      key={`${archivo.name}-${archivo.size}-${index}`}
                      className="flex items-center justify-between gap-3 rounded border bg-zinc-50 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-zinc-700">
                          📎 {archivo.name}
                        </div>

                        <div className="text-[10px] text-zinc-400">
                          {(archivo.size / 1024).toFixed(1)} KB
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => eliminarAdjunto(index)}
                        className="shrink-0 rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-100"
                      >
                        Quitar
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

          </div>
        </section>
      </div>

      {/* ===== BOTONES (solo pantalla) ===== */}
<div className="flex flex-wrap gap-2 print:hidden px-6 pb-8 items-center justify-between">
  {/* 🕓 Fecha y hora visible */}
  <div className="text-xs text-gray-500">
    <b>Fecha y hora:</b>{" "}
    {new Date().toLocaleString("es-CL", {
      dateStyle: "short",
      timeStyle: "short",
    })}
  </div>

  <div className="flex flex-wrap gap-2">
    {/* 🖨️ Imprimir */}
    <button
      className="bg-zinc-200 px-3 py-1 rounded"
      onClick={imprimir}
    >
      🖨️ Imprimir / PDF
    </button>

    {/* 💾 Botón Grabar Documento */}
    <button
      onClick={async () => {
        // 🔒 Evita doble clic inmediato en este botón.
        if (grabandoRef.current) return;

        grabandoRef.current = true;
        setSaving(true);
        setErrorMsg("");
        setSaveMsg("");

        try {
          if (!numeroNV?.trim()) {
            throw new Error(
              "No se ha generado el número de Nota de Venta."
            );
          }

          if (!clientName || !clientRut || !clientCode) {
            throw new Error(
              "Faltan datos del cliente (Nombre, RUT y Código Cliente)."
            );
          }

          if (lines.length === 0) {
            throw new Error(
              "Agrega al menos un ítem antes de guardar."
            );
          }

          const descuentosInvalidos = lines.filter((l) => l.descuento > 20);
          if (descuentosInvalidos.length > 0) {
            throw new Error(
              "No se puede guardar: hay ítems con descuento superior al 20%."
            );
          }

          const resultado = await guardarNvEnSheets();

          alert(
            resultado.yaGuardada
              ? `✅ La Nota de Venta ${numeroNV} ya estaba guardada en Google Sheets.`
              : `✅ Nota de Venta ${numeroNV} guardada correctamente en Google Sheets.`
          );
        } catch (e: any) {
          console.error("❌ Error al grabar documento:", e);

          setErrorMsg(
            e?.message ||
              "Error al grabar documento."
          );

          alert(
            `❌ Error al grabar documento:\n\n${
              e?.message || "Error desconocido"
            }`
          );
        } finally {
          grabandoRef.current = false;
          setSaving(false);
        }
      }}
      disabled={saving || procesando || cargandoCorrelativo || !numeroNV.trim()}
      className={`px-3 py-1 rounded text-white transition ${
        saving || procesando || cargandoCorrelativo || !numeroNV.trim()
          ? "bg-gray-400 cursor-not-allowed"
          : "bg-blue-600 hover:bg-blue-700"
      }`}
    >
      {cargandoCorrelativo
        ? "⏳ Generando N°..."
        : saving
        ? "Grabando..."
        : "💾 Grabar Documento"}
    </button>

   {/* 💾 Guardar + PDF + Email */}
<button
  onClick={async () => {
    // ⛔ Evita doble envío y bloquea también mientras Grabar Documento
    // está ejecutando su POST.
    if (procesandoRef.current || procesando || procesado) return;

    try {
      await guardarPdfYEnviar();

      setProcesado(true);

      alert(
        `✅ Nota de Venta ${numeroNV} guardada en Sheets, PDF generado y correo enviado correctamente.`
      );
    } catch (err: any) {
      console.error(
        "❌ Error al guardar o enviar la Nota de Venta:",
        err
      );

      setProcesado(false);

      alert(
        `❌ No se pudo completar la Nota de Venta.\n\n${
          err?.message || "Error desconocido"
        }`
      );
    }
  }}
  disabled={procesando || procesado || cargandoCorrelativo || !numeroNV.trim()}
  className={`px-3 py-1 rounded text-white font-medium flex items-center gap-2 shadow transition ${
    procesado
      ? "bg-green-700 cursor-not-allowed"
      : procesando || cargandoCorrelativo || !numeroNV.trim()
      ? "bg-zinc-400 cursor-not-allowed"
      : "bg-emerald-600 hover:bg-emerald-700"
  }`}
>
  {procesado ? (
    <>
      ✅ Procesado
    </>
  ) : cargandoCorrelativo ? (
    <>
      <span className="animate-spin">⏳</span> Generando N°...
    </>
  ) : procesando ? (
    <>
      <span className="animate-spin">⏳</span> Enviando...
    </>
  ) : (
    <>
      💾 Guardar + 📄 PDF + 📧 Email
    </>
  )}
</button>




    {/* 🧹 Nueva NV */}
    <button
      className="bg-zinc-200 px-3 py-1 rounded"
      onClick={limpiarTodo}
    >
      🧹 Nueva NV
    </button>
  </div>
</div>


      {/* =========================================================================
         [K] ESTILOS DE IMPRESIÓN — PDF profesional
         ======================================================================= */}
      <style jsx>{`
        :global(html),
        :global(body),
        :global(#printArea) {
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }

        @media print {
          body * {
            visibility: hidden !important;
          }
          #printArea,
          #printArea * {
            visibility: visible !important;
          }
          #printArea {
            position: absolute !important;
            left: 0;
            top: 0;
            width: 100% !important;
          }

          input,
          select,
          textarea,
          button {
            border: none !important;
            background: transparent !important;
            box-shadow: none !important;
            padding: 0 !important;
            margin: 0 !important;
            width: auto !important;
            color: #000 !important;
            font-size: 11px !important;
            appearance: none !important;
          }

          .client-grid > label {
            display: inline-block !important;
            width: 32% !important;
            vertical-align: top !important;
            margin-right: 1.5% !important;
          }
          .client-grid > label.print\\:col-span-2 {
            width: 66% !important;
          }

          .overflow-x-auto {
            overflow: visible !important;
          }
          table {
            border-collapse: collapse !important;
            width: 100% !important;
            table-layout: fixed !important;
          }
          th,
          td {
            border: 1px solid #e5e5e5 !important;
            padding: 4px 6px !important;
            vertical-align: middle !important;
            font-variant-numeric: tabular-nums !important;
          }
          thead th {
            background: #f5f5f5 !important;
            text-align: center !important;
            font-weight: 600 !important;
          }

          thead tr th:nth-child(3),
          thead tr th:nth-child(5),
          thead tr th:nth-child(6),
          thead tr th:nth-child(10),
          tbody tr td:nth-child(3),
          tbody tr td:nth-child(5),
          tbody tr td:nth-child(6),
          tbody tr td:nth-child(10) {
            display: none !important;
          }

          th:nth-child(1),
          td:nth-child(1) {
            width: 70px !important;
            font-size: 10px !important;
            text-align: left !important;
          }
          th:nth-child(2),
          td:nth-child(2) {
            width: auto !important;
            white-space: normal !important;
          }
          th:nth-child(4),
          td:nth-child(4) {
            width: 60px !important;
            text-align: center !important;
          }

          th:nth-child(7),
          td:nth-child(7) {
            width: 70px !important;
            text-align: right !important;
            padding-right: 2px !important;
          }
          td:nth-child(7) input {
            width: 60px !important;
            text-align: right !important;
            padding: 0 !important;
            margin: 0 !important;
          }

          th:nth-child(8),
          td:nth-child(8) {
            width: 135px !important;
            text-align: right !important;
            padding-left: 4px !important;
          }

          th:nth-child(9),
          td:nth-child(9) {
            width: 125px !important;
            text-align: right !important;
          }

          tfoot tr td {
            border-top: 2px solid #2B6CFF !important;
            font-weight: 700 !important;
          }

          .print\\:hidden {
            display: none !important;
          }
          @page {
            size: A4;
            margin: 12mm;
          }
          header,
          section,
          table,
          h1,
          h2 {
            break-inside: avoid;
          }
        }
      `}</style>
    </>
  );
      }