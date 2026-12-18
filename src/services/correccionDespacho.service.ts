import { claveLinea, entregadoPorLinea, EntregaPedido, IPedido, PedidoModel } from "../models/pedido.model";

export const SALIDA_CAMBIO = "El despacho cambió. Actualiza el pedido antes de continuar.";

/** Reabre solo el saldo físico de una salida completa. La OP y su factura siguen vigentes. */
export async function corregirSalida(
  pedido: IPedido,
  datos: { salidaAt?: unknown; motivo?: unknown; cantidades?: unknown },
  por: string,
  bodega: string | null
) {
  const { despacho, entregas, items } = pedido;
  const ultima = entregas?.at(-1);
  if (pedido.estado !== "aprobado" || !despacho || !ultima ||
      despacho.salidaAt.toISOString() !== datos.salidaAt || ultima.at.getTime() !== despacho.salidaAt.getTime()) {
    return { status: 409, message: SALIDA_CAMBIO };
  }
  const motivo = typeof datos.motivo === "string" ? datos.motivo.trim() : "";
  if (motivo.length < 3 || motivo.length > 500) {
    return { status: 400, message: "Indica el motivo de la corrección (3 a 500 caracteres)." };
  }
  const { cantidades } = datos;
  if (!Array.isArray(cantidades) || cantidades.length !== items.length) {
    return { status: 400, message: "Indica cuánto salió de cada producto." };
  }

  const claves = new Set(items.map(claveLinea));
  const total = entregadoPorLinea(entregas);
  if (claves.size !== items.length || Object.keys(total).some(k => !claves.has(k)) ||
      items.some(it => Math.abs((total[claveLinea(it)] || 0) - it.cantidad) > 1e-8)) {
    return { status: 409, message: "Las entregas no coinciden con el pedido. Revisa el historial." };
  }
  const salio = entregadoPorLinea([ultima]);
  const nuevas: EntregaPedido["cantidades"] = [];
  let cambio = false;
  for (const [i, it] of items.entries()) {
    const antes = salio[claveLinea(it)] || 0;
    const cantidad = cantidades[i];
    if (!Number.isFinite(cantidad) || cantidad < 0 || cantidad > antes) {
      return { status: 400, message: `${it.productoNombre}: la última salida fue de ${antes} ${it.unidad || "unidades"}.` };
    }
    if (cantidad !== antes) {
      if (bodega && bodega !== it.bodega) return { status: 403, message: "Solo puedes corregir tu bodega." };
      cambio = true;
    }
    if (cantidad > 0) nuevas.push({ productoCodigo: it.productoCodigo, bodega: it.bodega, cantidad });
  }
  if (!cambio || !nuevas.length) {
    return { status: 400, message: "Reduce alguna cantidad y conserva lo que sí salió." };
  }

  // Las fotos y la nota pueden haberse editado después de cerrar el despacho.
  const corregida: EntregaPedido = {
    at: ultima.at, por: ultima.por, cantidades: nuevas,
    fotos: despacho.fotos, observacion: despacho.observacion,
  };
  const actualizado = await PedidoModel.findOneAndUpdate(
    { _id: pedido._id, estado: "aprobado", "despacho.salidaAt": despacho.salidaAt,
      updatedAt: pedido.updatedAt, __v: pedido.get("__v") },
    {
      $set: { [`entregas.${entregas!.length - 1}`]: corregida },
      $unset: { despacho: 1 },
      $push: { correccionesDespacho: { at: new Date(), por, motivo, anterior: ultima, corregida } },
      $inc: { __v: 1 },
    },
    { new: true, runValidators: true }
  );
  if (!actualizado) return { status: 409, message: SALIDA_CAMBIO };
  return { status: 200, data: actualizado };
}
