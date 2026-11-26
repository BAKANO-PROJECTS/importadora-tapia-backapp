import mongoose, { Schema, Document } from "mongoose";

/**
 * Mercadería apartada para un traslado entre bodegas (p.ej. el camión a
 * Quito). Bodega hace el egreso en el ERP uno o dos días después; mientras
 * tanto la app la descuenta del disponible para que nadie la venda.
 */
export interface ISeparacion extends Document {
  productoCodigo: string;
  productoNombre: string;
  bodega: string;
  cantidad: number;
  /** A dónde va (p.ej. "Quito") o una nota corta del camión. */
  destino: string;
  por: string;
  /** Alguien confirmó que el ERP ya hizo el egreso: deja de apartar. */
  liberada?: { at: Date; por: string };
  createdAt: Date;
}

const separacionSchema = new Schema<ISeparacion>(
  {
    productoCodigo: { type: String, required: true, trim: true },
    productoNombre: { type: String, required: true, trim: true },
    bodega: { type: String, required: true, trim: true },
    cantidad: { type: Number, required: true, min: 0 },
    destino: { type: String, required: true, trim: true, maxlength: 120 },
    por: { type: String, required: true },
    liberada: {
      type: new Schema({ at: { type: Date, required: true }, por: { type: String, required: true } }, { _id: false }),
      default: undefined,
    },
  },
  { timestamps: true }
);

export const SeparacionModel = mongoose.model<ISeparacion>("Separacion", separacionSchema);
