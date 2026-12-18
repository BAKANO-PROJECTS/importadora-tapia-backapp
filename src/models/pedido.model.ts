import mongoose, { Schema, Document } from "mongoose";

/**
 * "en_espera": administración aún no aprueba y deja un mensaje al asesor
 * (p.ej. que respalde facturas pendientes). Luego lo aprueba o rechaza.
 * "anulado": el pedido se cae después de enviado o aprobado (el cliente ya no
 * lo quiere, se pasó del cupo...). Libera el stock y no se despacha.
 * "rechazado_cliente": el pedido aprobado llegó (o iba a llegar) y el cliente
 * no lo recibió: la mercadería regresa. Ya no queda pendiente de entregar,
 * devuelve el cupo y no suma en ventas.
 */
export type EstadoPedido = "enviado" | "aprobado" | "rechazado" | "en_espera" | "anulado" | "rechazado_cliente";

export const ESTADOS_PEDIDO: EstadoPedido[] = ["enviado", "aprobado", "rechazado", "en_espera", "anulado", "rechazado_cliente"];

/** Estados terminados: ya no cambian de estado, no se anulan ni se ajustan. */
export const ESTADOS_CERRADOS: EstadoPedido[] = ["rechazado", "anulado", "rechazado_cliente"];

/** Quién anuló el pedido, por qué y cuándo. */
export interface Anulacion {
  motivo: string;
  por: string;
  rol: string;
  at: Date;
}

/** Una salida de bodega (parcial o la última). Las cantidades van por producto y bodega. */
export interface EntregaPedido {
  at: Date;
  por: string;
  cantidades: { productoCodigo: string; bodega?: string; cantidad: number }[];
  fotos: string[];
  observacion?: string;
}

/** Clave de una línea del pedido para cruzar entregas (las líneas pueden cambiar al ajustar). */
export const claveLinea = (it: { productoCodigo: string; bodega?: string }) => `${it.productoCodigo}|${it.bodega || ""}`;

/** Cuánto ya salió de cada línea, por clave. */
export function entregadoPorLinea(entregas?: EntregaPedido[]): Record<string, number> {
  const m: Record<string, number> = {};
  for (const e of entregas || []) for (const c of e.cantidades) m[claveLinea(c)] = (m[claveLinea(c)] || 0) + c.cantidad;
  return m;
}

/** Cuándo y quién marcó el pedido como facturado en el ERP. */
export interface Facturacion {
  at: Date;
  por: string;
  numeroFactura?: string;
}

/** Administración bajó cantidades (o quitó líneas) de un pedido ya enviado. */
export interface AjustePedido {
  at: Date;
  por: string;
  nota?: string;
  cambios: { productoNombre: string; antes: number; despues: number }[];
}

export interface PedidoItem {
  productoCodigo: string;
  productoNombre: string;
  unidad?: string;
  bodega?: string;
  cantidad: number;
  precioUnitario: number;
  subtotal: number;
  /**
   * Producto que se vende por libra pero sale en saco: libras de cada saco al
   * momento del pedido. `cantidad` y `precioUnitario` siguen en la unidad del
   * ERP (libras) para que stock, cupos y factura cuadren; esto es para mostrar sacos.
   */
  librasPorSaco?: number;
}

/**
 * Stock del ERP de los productos del pedido cuando se aprobó (antes de
 * facturar). Sirve para saber si el ERP ya descontó un pedido marcado facturado.
 */
export interface StockAlAprobar {
  at: Date;
  stocks: { clave: string; stock: number }[];
}

/** Despacho que no pudo salir el día previsto: cuándo sale y por qué. */
export interface RetrasoDespacho {
  /** Cuándo se registró (hora del servidor): el día que no salió. */
  registradoAt: Date;
  /** Nueva fecha de salida, "YYYY-MM-DD" en hora de Ecuador. */
  nuevaFecha: string;
  motivo: string;
  registradoPor: string;
}

/** Cada cambio de estado hecho por administración, con su nota y quién lo hizo. */
export interface CambioEstado {
  estado: EstadoPedido;
  nota?: string;
  por: string;
  at: Date;
}

export interface IPedido extends Document {
  numero: string;
  vendedorId: string;
  vendedorNombre: string;
  venCodigo?: string;
  clienteNombre: string;
  clienteCodigo?: string;
  items: PedidoItem[];
  total: number;
  /** Plazo de crédito acordado con el cliente, en días (0 = contado). Obligatorio. */
  plazoCreditoDias: number;
  fotoUrl?: string;
  /** Fotos de la orden de pedido en papel (fotoUrl es la primera, por compatibilidad). */
  fotos?: string[];
  /** Salida de bodega: hora del servidor, fotos y quién la marcó. */
  despacho?: { salidaAt: Date; fotos: string[]; observacion?: string; despachadoPor: string };
  /** Salidas de bodega cuando el cliente recibe por partes (la que completa el pedido llena `despacho`). */
  entregas?: EntregaPedido[];
  correccionesDespacho?: {
    at: Date;
    por: string;
    motivo: string;
    anterior: EntregaPedido;
    corregida: EntregaPedido;
  }[];
  /** Historial de retrasos del despacho (el último es el vigente). */
  retrasos?: RetrasoDespacho[];
  observacion?: string;
  motivoRechazo?: string;
  /** Comentario de administración al aprobar (p.ej. "Transferencia OK"). */
  comentarioAprobacion?: string;
  /** Mensaje al asesor mientras el pedido está en espera. */
  motivoEspera?: string;
  historialEstado?: CambioEstado[];
  anulacion?: Anulacion;
  /** El cliente no recibió el pedido: motivo, quién lo registró y si ya había salido de bodega. */
  rechazoCliente?: Anulacion & { yaHabiaSalido: boolean };
  ajustes?: AjustePedido[];
  /**
   * Administración ya facturó el pedido en el ERP. El ERP descuenta el stock al
   * facturar (no al aprobar): hasta entonces el pedido aprobado sigue reservando.
   */
  facturacion?: Facturacion;
  stockAlAprobar?: StockAlAprobar;
  /** Alguien confirmó que el ERP ya descontó este pedido: deja de apartar. */
  erpDescontado?: { at: Date; por: string };
  estado: EstadoPedido;
  createdAt: Date;
  updatedAt: Date;
}

const itemSchema = new Schema<PedidoItem>(
  {
    productoCodigo: { type: String, required: true },
    productoNombre: { type: String, required: true },
    unidad: { type: String },
    bodega: { type: String },
    cantidad: { type: Number, required: true, min: 0 },
    precioUnitario: { type: Number, required: true, min: 0 },
    subtotal: { type: Number, required: true, min: 0 },
    librasPorSaco: { type: Number, min: 0 },
  },
  { _id: false }
);

const entregaSchema = new Schema(
  {
    at: { type: Date, required: true },
    por: { type: String, required: true },
    cantidades: {
      type: [
        new Schema(
          {
            productoCodigo: { type: String, required: true },
            bodega: { type: String },
            cantidad: { type: Number, required: true, min: 0 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    fotos: { type: [String], default: [] },
    observacion: { type: String },
  },
  { _id: false }
);

const pedidoSchema = new Schema<IPedido>(
  {
    numero: { type: String, required: true, unique: true },
    vendedorId: { type: String, required: true, index: true },
    vendedorNombre: { type: String, required: true },
    venCodigo: { type: String },
    clienteNombre: { type: String, required: true },
    clienteCodigo: { type: String },
    items: { type: [itemSchema], required: true },
    total: { type: Number, required: true, min: 0 },
    plazoCreditoDias: { type: Number, required: true, min: 0, max: 365 },
    fotoUrl: { type: String },
    fotos: { type: [String], default: undefined },
    despacho: {
      type: new Schema(
        {
          salidaAt: { type: Date, required: true },
          fotos: { type: [String], default: [] },
          observacion: { type: String },
          despachadoPor: { type: String, required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    entregas: { type: [entregaSchema], default: undefined },
    correccionesDespacho: {
      type: [
        new Schema({
          at: { type: Date, required: true },
          por: { type: String, required: true },
          motivo: { type: String, required: true, maxlength: 500 },
          anterior: { type: entregaSchema, required: true },
          corregida: { type: entregaSchema, required: true },
        }, { _id: false }),
      ],
      default: undefined,
    },
    retrasos: {
      type: [
        new Schema(
          {
            registradoAt: { type: Date, required: true },
            nuevaFecha: { type: String, required: true },
            motivo: { type: String, required: true },
            registradoPor: { type: String, required: true },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    observacion: { type: String },
    motivoRechazo: { type: String },
    comentarioAprobacion: { type: String },
    motivoEspera: { type: String },
    historialEstado: {
      type: [
        new Schema(
          {
            estado: { type: String, enum: ESTADOS_PEDIDO, required: true },
            nota: { type: String },
            por: { type: String, required: true },
            at: { type: Date, required: true },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    anulacion: {
      type: new Schema(
        {
          motivo: { type: String, required: true },
          por: { type: String, required: true },
          rol: { type: String, required: true },
          at: { type: Date, required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    rechazoCliente: {
      type: new Schema(
        {
          motivo: { type: String, required: true },
          por: { type: String, required: true },
          rol: { type: String, required: true },
          at: { type: Date, required: true },
          yaHabiaSalido: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      default: undefined,
    },
    ajustes: {
      type: [
        new Schema(
          {
            at: { type: Date, required: true },
            por: { type: String, required: true },
            nota: { type: String },
            cambios: {
              type: [
                new Schema(
                  {
                    productoNombre: { type: String, required: true },
                    antes: { type: Number, required: true },
                    despues: { type: Number, required: true },
                  },
                  { _id: false }
                ),
              ],
              default: [],
            },
          },
          { _id: false }
        ),
      ],
      default: undefined,
    },
    facturacion: {
      type: new Schema(
        {
          at: { type: Date, required: true },
          por: { type: String, required: true },
          numeroFactura: { type: String, trim: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    stockAlAprobar: {
      type: new Schema(
        {
          at: { type: Date, required: true },
          stocks: {
            type: [new Schema({ clave: { type: String, required: true }, stock: { type: Number, required: true } }, { _id: false })],
            default: [],
          },
        },
        { _id: false }
      ),
      default: undefined,
    },
    erpDescontado: {
      type: new Schema({ at: { type: Date, required: true }, por: { type: String, required: true } }, { _id: false }),
      default: undefined,
    },
    // El vendedor SIEMPRE puede enviar; administración aprueba, rechaza o lo deja en espera.
    // No emite factura: es una orden que Tapia procesa en su ERP.
    estado: {
      type: String,
      enum: ESTADOS_PEDIDO,
      default: "enviado",
    },
  },
  { timestamps: true }
);

export const PedidoModel = mongoose.model<IPedido>("Pedido", pedidoSchema);
