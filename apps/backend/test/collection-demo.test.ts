import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { JwtService } from "@nestjs/jwt";
import { bootstrapCollection } from "../prisma/bootstrap-collection";
const db = new PrismaClient();
const api = process.env.COLLECTION_TEST_API ?? "http://127.0.0.1:4198/api/v1";
test("Presentation stand runs the real workflow once, protects roles/tenants, isolates stock and notifications, and restores runs", async (t) => {
  assert(new URL(process.env.DATABASE_URL!).pathname.endsWith("_spec"));
  t.after(() => db.$disconnect());
  const organizationId = "demo-presenter-spec-" + randomUUID();
  process.env.COLLECTION_ORGANIZATION_ID = organizationId;
  await bootstrapCollection(db);
  async function actor(code: string) {
    const u = await db.user.create({
      data: {
        organizationId,
        fullName: "Stand spec " + code,
        passwordHash: "unloggable",
        userRoles: { create: { role: { connect: { code } } } },
      },
    });
    const token = await new JwtService().signAsync(
      { sub: u.id },
      { secret: process.env.JWT_ACCESS_SECRET ?? "dev-access" },
    );
    return { ...u, token };
  }
  const owner = await actor("OWNER"),
    secondOwner = await actor("OWNER"),
    collector = await actor("COLLECTOR");
  async function request(
    path: string,
    token = owner.token,
    input?: object,
    expected = 200,
  ) {
    const r = await fetch(api + path, {
      method: input ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    const body = await r.json();
    assert(
      [expected, ...(expected === 200 ? [201] : [])].includes(r.status),
      JSON.stringify({ status: r.status, path, body }),
    );
    return body;
  }
  const id = randomUUID(),
    path = "/collection/demo/" + id;
  await request("/collection/demo", collector.token, { id }, 403);
  let view = await request("/collection/demo", owner.token, { id });
  assert.equal(view.step, 0);
  assert.equal(view.state.trips.length, 0);
  await request(path, secondOwner.token, undefined, 404);
  await request(path + "/step", owner.token, { step: 3, input: {} }, 409);
  await request(
    path + "/step",
    owner.token,
    { step: 0, input: { bagCount: 40, weightKg: "0" } },
    400,
  );
  const inputs = [
    { bagCount: 40, weightKg: "20000" },
    { phone: "+70000000001", plateNumber: "DEMO001" },
    {},
    {},
    {},
    { sedimentPercent: "6", moisturePercent: "37", colorPercent: "41" },
    { weightKg: "19000" },
    { weightKg: "19000", bagCount: 20 },
    {
      sedimentPercent: "3",
      moisturePercent: "35",
      conductivity: "300",
      waterTransparent: true,
      colorCompliant: true,
      packagingCompliant: true,
    },
    {
      bags: [
        {
          weightKg: "500",
          laboratory: {
            sedimentPercent: "2",
            moisturePercent: "0.3",
            conductivity: "300",
            waterTransparent: true,
            colorCompliant: true,
            bulkDensity: "400",
          },
        },
        {
          weightKg: "525",
          laboratory: {
            sedimentPercent: "6",
            moisturePercent: "0.3",
            conductivity: "300",
            waterTransparent: true,
            colorCompliant: true,
            bulkDensity: "400",
          },
        },
        {
          weightKg: "500",
          laboratory: {
            sedimentPercent: "2",
            moisturePercent: "1",
            conductivity: "300",
            waterTransparent: true,
            colorCompliant: true,
            bulkDensity: "400",
          },
        },
      ],
    },
  ];
  for (let step = 0; step < inputs.length; step++) {
    view = await request(path + "/step", owner.token, {
      step,
      input: inputs[step],
    });
    assert.equal(view.step, step + 1);
    if (step === 0) {
      const again = await request(path + "/step", owner.token, {
        step,
        input: inputs[step],
      });
      assert.equal(again.state.trips.length, 1);
      assert(!JSON.stringify(again).includes("qrToken"));
    }
    if (step === 5) assert.equal(view.state.trips[0].acceptedWeightKg, "19000");
  }
  const stock = (kind: string) =>
    view.state.stock
      .filter((s: any) => s.state === kind)
      .reduce((n: number, s: any) => n + Number(s._sum.remainingKg), 0);
  assert.equal(stock("RAW"), 0);
  assert.equal(stock("WASHED"), 17475);
  assert.equal(stock("FINISHED"), 500);
  assert.equal(stock("REJECT"), 525);
  assert.equal(stock("REDRY"), 500);
  assert.equal(view.history.length, 10);
  assert(view.notices.length >= 10);
  assert.equal((await request(path)).step, 10);
  assert.equal(await db.collectionTrip.count({ where: { organizationId } }), 0);
  assert.equal(
    await db.collectionBatch.count({ where: { organizationId } }),
    0,
  );
  assert.equal(await db.notification.count({ where: { organizationId } }), 0);
  const fresh = await request("/collection/demo", owner.token, {
    id: randomUUID(),
  });
  assert.equal(fresh.step, 0);
  assert.equal(fresh.state.stock.length, 0);
  // Real pre-drying failure returns the whole shipment to its original wash, rather than crediting drying.
  for (let step = 0; step <= 8; step++)
    await request("/collection/demo/" + fresh.id + "/step", owner.token, {
      step,
      input:
        step === 8 ? { ...inputs[step], conductivity: "401" } : inputs[step],
    });
  const rework = await request("/collection/demo/" + fresh.id);
  assert.equal(rework.state.shipments[0].laboratory.disposition, "REWORK");
  assert.equal(rework.state.shipments[0].laboratory.returnedWeightKg, "19000");
  assert.equal(
    rework.state.stock
      .filter((s: any) => s.state === "RAW")
      .reduce((n: number, s: any) => n + Number(s._sum.remainingKg), 0),
    19000,
  );
});
