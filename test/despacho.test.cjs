// pnpm build && MONGO_TEST_PORT=27017 node --test test/despacho.test.cjs
// Solo usa una BD nueva y aleatoria en un mongod local de pruebas.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { createApp } = require("../dist/app");
const { PedidoModel } = require("../dist/models/pedido.model");
const { UserModel } = require("../dist/models/user.model");
const { conReservas } = require("../dist/services/stock.service");

const { server } = createApp();
const salidaAt = "2026-01-01T17:00:00.000Z";
const bodega = "Guayaquil";
const linea = (productoCodigo, cantidad) => ({ productoCodigo, cantidad, bodega });
const cantidades = [linea("A", 2750), linea("B", 440)];
const entrega = { at: salidaAt, por: "bodega@example.org", cantidades, fotos: ["original"] };
const pedido = (extra = {}) => PedidoModel.create({
  numero: crypto.randomUUID(), estado: "aprobado", total: 5940, plazoCreditoDias: 60,
  vendedorId: "1", vendedorNombre: "asesor", clienteNombre: "prueba",
  items: cantidades.map((c,i) => ({ ...c, productoNombre: c.productoCodigo,
    precioUnitario: [2,1][i], subtotal: [5500,440][i], librasPorSaco: [55,44][i] })),
  despacho: { salidaAt, despachadoPor: entrega.por, fotos: ["editada"], observacion: "nota" },
  entregas: [entrega], facturacion: { at: salidaAt, numeroFactura: "F1", por: "admin" }, ...extra
});
const correccion = { salidaAt, cantidades: [1375,440], motivo: "Retiro parcial" };
let admin;
before(async () => {
  const port = process.env.MONGO_TEST_PORT;
  assert.match(port || "", /^\d+$/, "Indica el puerto del mongod de pruebas");
  process.env.DB_URI = "mongodb://127.0.0.1:" + port + "/test_" + crypto.randomUUID();
  process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
  await mongoose.connect(process.env.DB_URI);
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  admin = await usuario("admin");
});
after(async () => { server.close(); await mongoose.disconnect(); });

async function usuario(role, bodega) {
  const u = await UserModel.create({ name: "tester", email: crypto.randomUUID()+"@example.org", password: crypto.randomUUID(), role, bodega });
  return jwt.sign({ id: String(u._id), email: u.email, role }, process.env.JWT_SECRET);
}
async function patch(p, body, ruta = "/correccion", token = admin) {
  const res = await fetch("http://127.0.0.1:"+server.address().port+"/api/pedidos/"+p._id+"/despacho"+ruta, {
    method: "PATCH", headers: { "Content-Type": "application/json", Authorization: "Bearer "+token },
    body: JSON.stringify(body),
  });
  return res.status;
}

test("corrige solo la salida, conserva comprobantes y permite retirar el saldo una sola vez", async () => {
  const p = await pedido();
  const token = await usuario("bodega", bodega);
  const resultados = await Promise.all([1,2].map(() => patch(p, correccion, "/correccion", token)));
  assert.deepEqual(resultados.sort(), [200,409]);
  const actual = await PedidoModel.findById(p._id).lean();
  assert.equal(actual.despacho, undefined);
  assert.equal(actual.total, 5940);
  assert.deepEqual(actual.items, p.toObject().items);
  assert.deepEqual(actual.facturacion, p.toObject().facturacion);
  assert.deepEqual(actual.entregas[0].cantidades.map(c => c.cantidad), [1375,440]);
  assert.deepEqual(actual.entregas[0].fotos, ["editada"]);
  assert.equal(actual.entregas[0].observacion, "nota");
  assert.deepEqual(actual.correccionesDespacho[0].anterior, p.toObject().entregas[0]);
  assert.equal(actual.correccionesDespacho[0].motivo, correccion.motivo);
  assert.equal(await patch(p, { fotos: [], salidaAt }, ""), 409);
  assert.equal(await patch(p, { fotos: [] }, ""), 409);
  assert.equal(await patch(p, { cantidades: [1375,1] }, ""), 400);
  assert.equal(await patch(p, { cantidades: [1375,0] }, ""), 200);
  assert.equal(await patch(p, correccion), 409);
  const final = await PedidoModel.findById(p._id).lean();
  assert.ok(final.despacho.salidaAt);
  assert.equal(final.entregas.length, 2);
  assert.deepEqual(final.entregas[1].cantidades, [linea("A",1375)]);
});

test("no permite aumentar, vaciar, omitir el motivo, corregir sin permisos ni alterar una salida anterior", async () => {
  const p = await pedido({ entregas: [
    { ...entrega, at: new Date(0), cantidades: [linea("B",440)] },
    { ...entrega, cantidades: [linea("A",2750)] }
  ] });
  for (const cantidades of [[2750,0],[2751,0],[0,0],[200,1],[null,0],[-1,0],[1]]) {
    assert.equal(await patch(p, { ...correccion, cantidades }), 400);
  }
  const parcial = { ...correccion, cantidades: [1375,0] };
  assert.equal(await patch(p, { ...parcial, motivo: " " }), 400);
  for (const token of [await usuario("vendedor"), await usuario("bodega","Quito")]) {
    assert.equal(await patch(p, parcial, "/correccion", token), 403);
  }
  assert.equal(await patch(p, parcial), 200);
  assert.deepEqual((await PedidoModel.findById(p._id).lean()).entregas[0], p.toObject().entregas[0]);
  assert.equal(await patch(await pedido({ estado:"anulado" }), correccion), 409);
  assert.equal(await patch(await pedido({ entregas:[] }), correccion), 409);
});

test("anular libera cinco unidades sin eliminar las reservas de otras órdenes", async () => {
  const reservar = (cantidad, estado) => pedido({ estado, despacho: undefined, entregas: undefined, facturacion: undefined,
    items: [{...linea("C",cantidad),productoNombre:"Canguil",precioUnitario:1,subtotal:cantidad}] });
  await reservar(5,"anulado");
  const inventario = async () => (await conReservas([{ pro_codigo:"C", bod_nombre:bodega, stock_actual:"7" }],true))[0];
  assert.equal((await inventario()).disponible,7);
  await reservar(275,"enviado");
  await reservar(30,"enviado");
  const row = await inventario();
  assert.equal(row.reservado,305);
  assert.equal(row.disponible,0);
  assert.equal(row.reservadoPor.length,2);
});
