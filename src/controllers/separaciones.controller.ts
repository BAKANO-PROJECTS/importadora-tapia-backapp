import { Response, NextFunction } from "express";
import mongoose from "mongoose";
import { SeparacionModel } from "../models/separacion.model";
import { UserModel } from "../models/user.model";
import { inventarioErp, validarDisponibilidad } from "../services/stock.service";
import { AuthRequest } from "../types/AuthRequest";

/** Nombre de quien separa o libera (si no se encuentra, su correo). */
async function nombreDe(req: AuthRequest): Promise<string> {
  const u = req.user?.id && mongoose.isValidObjectId(req.user.id) ? await UserModel.findById(req.user.id).select("name").lean() : null;
  return u?.name || req.user!.email;
}

/**
 * Mercadería que va en camión a otra bodega (p.ej. Quito): se aparta del
 * disponible desde que se carga hasta que bodega hace el egreso en el ERP.
 */
export const SeparacionesController = {
  async crear(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const productoCodigo = String(req.body?.productoCodigo || "").trim();
      const bodega = String(req.body?.bodega || "").trim();
      const destino = String(req.body?.destino || "").trim().slice(0, 120);
      const cantidad = Number(req.body?.cantidad);
      if (!Number.isFinite(cantidad) || cantidad <= 0) {
        res.status(400).json({ success: false, message: "Indica cuánto se separa" });
        return;
      }
      if (destino.length < 2) {
        res.status(400).json({ success: false, message: "Indica a dónde va (p.ej. Quito)" });
        return;
      }
      const fila = (await inventarioErp()).find((x) => String(x.pro_codigo) === productoCodigo && x.bod_nombre === bodega);
      if (!fila) {
        res.status(400).json({ success: false, message: "Ese producto no está en el inventario de esa bodega" });
        return;
      }
      const productoNombre = String(fila.pro_nombre);
      const error = await validarDisponibilidad([{ productoCodigo, productoNombre, bodega, cantidad }]);
      if (error) {
        res.status(409).json({ success: false, message: error.replace("pediste", "separas") });
        return;
      }
      const s = await SeparacionModel.create({ productoCodigo, productoNombre, bodega, cantidad, destino, por: await nombreDe(req) });
      res.status(201).json({ success: true, data: s });
    } catch (error) {
      next(error);
    }
  },

  /** Bodega ya hizo el egreso en el ERP: la cantidad deja de apartarse. */
  async liberar(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const id = String(req.params.id);
      const s = mongoose.isValidObjectId(id) ? await SeparacionModel.findById(id) : null;
      if (!s) {
        res.status(404).json({ success: false, message: "Separación no encontrada" });
        return;
      }
      if (!s.liberada) {
        s.set("liberada", { at: new Date(), por: await nombreDe(req) });
        await s.save();
      }
      res.json({ success: true, data: s });
    } catch (error) {
      next(error);
    }
  },
};
