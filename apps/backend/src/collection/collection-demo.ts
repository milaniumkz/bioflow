import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";
import {
  IsInt,
  IsObject,
  IsUUID,
  Max,
  Min,
  validateSync,
} from "class-validator";
import { plainToInstance, ClassConstructor } from "class-transformer";
import { Prisma } from "@prisma/client";
import { randomBytes } from "crypto";
import {
  CurrentUser,
  CurrentUser as Actor,
} from "../common/current-user.decorator";
import { CollectionService } from "./collection.service";
import { CollectionDriverService } from "./collection-driver.service";
import {
  CollectionAcceptanceDto,
  CollectionDryingIntakeDto,
  CollectionProductionDto,
  CollectionShipmentDto,
  CollectionTripDto,
  CollectionWashDto,
} from "./collection.dto";
import { ClaimDriverDto } from "./collection-driver.dto";

class StartDemoDto {
  @IsUUID() id!: string;
}
class DemoStepDto {
  @IsInt() @Min(0) @Max(9) step!: number;
  @IsObject() input!: Record<string, unknown>;
}
type Run = {
  id: string;
  organizationId: string;
  creatorId: string;
  step: number;
  warehouseId: string;
  factoryId: string;
  actors: Record<string, string>;
  driverToken: string;
  trip?: { id: string; qrToken: string; qrImage: string };
  shipment?: { id: string };
  history: { step: number; at: string }[];
};
function dto<T extends object>(type: ClassConstructor<T>, input: object): T {
  const value = plainToInstance(type, input);
  const errors = validateSync(value, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  if (errors.length)
    throw new BadRequestException(
      "Проверьте заполнение полей: " + errors.map((e) => e.property).join(", "),
    );
  return value;
}
const asJson = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

/** Uses the real workflow, with a separate tenant and unloggable actors for every rehearsal. */
@Injectable()
export class CollectionDemoService {
  constructor(
    private readonly collection: CollectionService,
    private readonly driver: CollectionDriverService,
  ) {}
  private key(id: string, user: Actor) {
    this.collection.require(user); // OWNER / ADMIN only, including the Collection DB guard.
    if (!/^[0-9a-f-]{36}$/i.test(id))
      throw new BadRequestException("Некорректный номер демонстрации");
    return {
      organizationId: user.organizationId,
      key: `collection-demo:${user.id}:${id}`,
    };
  }
  private async run(id: string, user: Actor) {
    const record = await this.collection.db.systemSetting.findUnique({
      where: { organizationId_key: this.key(id, user) },
    });
    if (!record)
      throw new NotFoundException(
        "Демонстрация не найдена. Начните новый показ.",
      );
    const run = record.value as unknown as Run;
    if (
      run.creatorId !== user.id ||
      run.organizationId !== `collection-demo-${id}`
    )
      throw new NotFoundException();
    return run;
  }
  private actor(run: Run, role: string): Actor {
    return {
      id: run.actors[role],
      organizationId: run.organizationId,
      roles: [role],
      permissions: [],
    };
  }
  async start(id: string, user: Actor) {
    const key = this.key(id, user);
    await this.collection.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key.key}))`;
      if (
        await tx.systemSetting.findUnique({
          where: { organizationId_key: key },
        })
      )
        return;
      const organizationId = `collection-demo-${id}`;
      await tx.organization.create({
        data: { id: organizationId, name: "Учебный стенд Collection" },
      });
      const warehouse = await tx.collectionLocation.create({
        data: {
          organizationId,
          code: "DEMO-WASH",
          name: "Учебная мойка · Гелиос",
          kind: "WAREHOUSE",
        },
      });
      const factory = await tx.collectionLocation.create({
        data: {
          organizationId,
          code: "DEMO-DRY",
          name: "Учебная сушка · СЭЗ",
          kind: "FACTORY",
        },
      });
      const actors: Record<string, string> = {};
      for (const [role, name, locationId] of [
        ["OWNER", "Владелец стенда", ""],
        ["COLLECTOR", "Учебный сборщик", ""],
        ["WAREHOUSE_MANAGER", "Ответственный мойки", warehouse.id],
        ["FACTORY_MANAGER", "Ответственный сушки", factory.id],
      ]) {
        const actor = await tx.user.create({
          data: {
            organizationId,
            fullName: name,
            passwordHash: "!unloggable-demo-" + randomBytes(32).toString("hex"),
            userRoles: { create: { role: { connect: { code: role } } } },
          },
        });
        actors[role] = actor.id;
        if (locationId)
          await tx.collectionMembership.create({
            data: { userId: actor.id, locationId },
          });
      }
      const run: Run = {
        id,
        organizationId,
        creatorId: user.id,
        step: 0,
        warehouseId: warehouse.id,
        factoryId: factory.id,
        actors,
        driverToken: randomBytes(32).toString("base64url"),
        history: [],
      };
      await tx.systemSetting.create({ data: { ...key, value: asJson(run) } });
    });
    return this.view(id, user);
  }
  async view(id: string, user: Actor) {
    const run = await this.run(id, user);
    const state = await this.collection.state(this.actor(run, "OWNER"));
    const notices = await this.collection.db.notification.findMany({
      where: { organizationId: run.organizationId, userId: run.actors.OWNER },
      select: { id: true, title: true, body: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return {
      id,
      step: run.step,
      history: run.history,
      qrImage: run.trip?.qrImage,
      state,
      notices,
    };
  }
  async advance(id: string, request: DemoStepDto, user: Actor) {
    // Serialize the presenter controls; business services retain their own transaction/idempotency guards.
    await this.collection.db.$transaction(
      async (tx) => {
        const key = this.key(id, user);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key.key}))`;
        const run = await this.run(id, user);
        if (request.step < run.step) return; // Retrying an acknowledged step never repeats inventory movements.
        if (request.step !== run.step)
          throw new ConflictException("Сначала выполните предыдущий шаг");
        const idempotencyKey = `demo:${id}:${request.step}`;
        const input = { ...request.input, idempotencyKey };
        switch (run.step) {
          case 0:
            run.trip = (await this.collection.createTrip(
              dto(CollectionTripDto, {
                ...input,
                warehouseId: run.warehouseId,
              }),
              this.actor(run, "COLLECTOR"),
            )) as Run["trip"];
            break;
          case 1: {
            const { idempotencyKey: ignored, ...identity } = input;
            await this.driver.claim(
              dto(ClaimDriverDto, {
                ...identity,
                token: run.trip!.qrToken,
                clientToken: run.driverToken,
              }),
            );
            break;
          }
          case 2:
          case 3:
          case 4:
            await this.driver.event(`Bearer ${run.driverToken}`, {
              requestId: idempotencyKey,
              type: ["LOADED", "DEPARTED", "ARRIVED"][run.step - 2],
              recordedAt: new Date().toISOString(),
            });
            break;
          case 5:
            await this.collection.confirmTrip(
              run.trip!.id,
              dto(CollectionAcceptanceDto, input),
              this.actor(run, "WAREHOUSE_MANAGER"),
            );
            break;
          case 6:
            await this.collection.wash(
              dto(CollectionWashDto, { ...input, locationId: run.warehouseId }),
              this.actor(run, "WAREHOUSE_MANAGER"),
            );
            break;
          case 7:
            run.shipment = (await this.collection.shipment(
              dto(CollectionShipmentDto, {
                ...input,
                locationId: run.warehouseId,
                factoryId: run.factoryId,
              }),
              this.actor(run, "WAREHOUSE_MANAGER"),
            )) as Run["shipment"];
            break;
          case 8:
            await this.collection.confirmShipment(
              run.shipment!.id,
              dto(CollectionDryingIntakeDto, input),
              this.actor(run, "FACTORY_MANAGER"),
            );
            break;
          case 9:
            await this.collection.production(
              dto(CollectionProductionDto, {
                ...input,
                locationId: run.factoryId,
              }),
              this.actor(run, "FACTORY_MANAGER"),
            );
            break;
        }
        run.history.push({ step: run.step, at: new Date().toISOString() });
        run.step++;
        await tx.systemSetting.update({
          where: { organizationId_key: key },
          data: { value: asJson(run) },
        });
      },
      { timeout: 30000 },
    );
    return this.view(id, user);
  }
}
@Controller("collection/demo")
export class CollectionDemoController {
  constructor(private readonly service: CollectionDemoService) {}
  @Post() start(@Body() body: StartDemoDto, @CurrentUser() user: Actor) {
    return this.service.start(body.id, user);
  }
  @Get(":id") view(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.service.view(id, user);
  }
  @Post(":id/step") step(
    @Param("id") id: string,
    @Body() body: DemoStepDto,
    @CurrentUser() user: Actor,
  ) {
    return this.service.advance(id, body, user);
  }
}
