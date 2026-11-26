import { Router } from "express";
import { InventarioController } from "../controllers/inventario.controller";
import { authMiddleware } from "../middlewares/auth.middleware";
import { adminOnly } from "../middlewares/adminOnly.middleware";
import { AsignacionesInventarioController } from "../controllers/asignacionesInventario.controller";
import { ReglasProductoController } from "../controllers/reglasProducto.controller";
import { CuposController } from "../controllers/cupos.controller";
import { SeparacionesController } from "../controllers/separaciones.controller";
import { permitirRoles } from "../middlewares/roles.middleware";

const inventarioRouter = Router();

inventarioRouter.use(authMiddleware);
inventarioRouter.get("/disponible", InventarioController.disponible);

// Inventario asignado por vendedor (el admin decide qué ve cada uno).
inventarioRouter.get("/asignaciones/mia", AsignacionesInventarioController.mia);
inventarioRouter.get("/asignaciones", adminOnly, AsignacionesInventarioController.list);
inventarioRouter.put("/asignaciones/:venCodigo", adminOnly, AsignacionesInventarioController.save);


// Reglas por producto (solo contado). Todos las leen; el admin las cambia.
inventarioRouter.get("/reglas", ReglasProductoController.list);
inventarioRouter.put("/reglas/:proCodigo", adminOnly, ReglasProductoController.save);

// Cupos por asesor de productos escasos. El vendedor ve los suyos; el admin los fija.
inventarioRouter.get("/cupos", CuposController.list);
inventarioRouter.put("/cupos/:proCodigo", adminOnly, CuposController.save);

// Mercadería que sale en camión a otra bodega: se aparta hasta que el ERP haga el egreso.
inventarioRouter.post("/separaciones", permitirRoles("admin", "bodega"), SeparacionesController.crear);
inventarioRouter.patch("/separaciones/:id/liberar", permitirRoles("admin", "bodega"), SeparacionesController.liberar);

export default inventarioRouter;
