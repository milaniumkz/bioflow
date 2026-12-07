"use client";
import { useEffect, useState, type FormEvent } from "react";
import { restoreBrowserSession, setSession, webRequest } from "../../session";
import {
  assessDryingIntake,
  assessDryingOutput,
  calculateCollectionLaboratory,
} from "@bioflow/shared-types";
import { LaboratoryResult } from "../laboratory";
import { DryingIntakeResult, DryingBagResult } from "../drying-laboratory";
import { kgAsTonnes, tonnesToKg } from "../weight-units";
import "./demo.css";
type Row = Record<string, any>;
const steps = [
  ["Сборщик", "Создать отправку и QR"],
  ["Водитель", "Сканировать учебный QR"],
  ["Водитель", "Загрузился"],
  ["Водитель", "Выехал"],
  ["Водитель", "Прибыл на мойку"],
  ["Приёмка мойки", "Лаборатория и приёмка сырья"],
  ["Мойка", "Перевести сырьё в мытое"],
  ["Мойка", "Отправить на сушку"],
  ["Приёмка сушки", "Лаборатория перед сушкой"],
  ["Производство", "Выпуск и лаборатория бигбегов"],
  ["Владелец", "Весь цикл пройден"],
];
const stageIndices = [0, 1, 5, 6, 8, 9];
const stageNames = [
  "Сборщик",
  "Водитель",
  "Приёмка мойки",
  "Мойка → сушка",
  "Приёмка сушки",
  "Готовая продукция",
];
const stockNames: Record<string, string> = {
  RAW: "Немытое",
  WASHED: "Мытое / на сушке",
  FINISHED: "Готовая продукция",
  REJECT: "Некондиция",
  REDRY: "Повторная сушка",
};
const statuses: Record<string, string> = {
  CREATED: "QR создан",
  LOADED: "Загрузился",
  DEPARTED: "В пути",
  ARRIVED: "Прибыл",
  ACCEPTED: "Принято",
  IN_TRANSIT: "В пути",
  REWORK: "Возврат на мойку",
};
const uuid = () => crypto.randomUUID();
export default function DemoPage() {
  const [ready, setReady] = useState(false),
    [account, setAccount] = useState<Row | null>(null),
    [token, setToken] = useState(""),
    [run, setRun] = useState<Row | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [inspect, setInspect] = useState<number | null>(null);
  async function attach(access: string) {
    if (!access) return;
    const me = await webRequest<Row>("/auth/me", access);
    if (!(me.roles ?? []).some((r: string) => ["OWNER", "ADMIN"].includes(r)))
      throw Error("Стенд доступен владельцу или администратору.");
    setAccount(me);
    setToken(access);
    const id = localStorage.getItem("collection-demo-run:" + me.id);
    if (id) {
      try {
        setRun(await webRequest<Row>("/collection/demo/" + id, access));
      } catch {
        localStorage.removeItem("collection-demo-run:" + me.id);
      }
    }
  }
  useEffect(() => {
    let alive = true;
    restoreBrowserSession()
      .then((t) => {
        if (alive) return attach(t);
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, []);
  async function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    try {
      const data = await webRequest<{
        accessToken: string;
        refreshToken: string;
      }>("/auth/login", undefined, {
        method: "POST",
        body: JSON.stringify({
          phone: f.get("phone"),
          password: f.get("password"),
          platform: "web",
        }),
      });
      setSession(data);
      await attach(data.accessToken);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    setBusy(true);
    setError("");
    try {
      const next = await webRequest<Row>("/collection/demo", token, {
        method: "POST",
        body: JSON.stringify({ id: uuid() }),
      });
      setRun(next);
      setInspect(null);
      localStorage.setItem("collection-demo-run:" + account!.id, next.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function advance(input: Row) {
    setBusy(true);
    setError("");
    try {
      const next = await webRequest<Row>(
        "/collection/demo/" + run!.id + "/step",
        token,
        { method: "POST", body: JSON.stringify({ step: run!.step, input }) },
      );
      setRun(next);
      setInspect(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const state = run?.state ?? {},
    trip = state.trips?.[0],
    shipment = state.shipments?.[0];
  const current = run?.step ?? 0,
    selected = inspect ?? current;
  const stock = (state.stock ?? []) as Row[];
  const sum = (kind: string) =>
    stock
      .filter((s) => s.state === kind)
      .reduce((n, s) => n + Number(s._sum.remainingKg ?? 0), 0);
  return (
    <main className="demo-shell">
      <header className="demo-header">
        <a href="/collection" className="demo-logo">
          collection<span>Демонстрационный стенд</span>
        </a>
        <div>
          <span className="demo-badge">Учебные данные</span>
          {run && (
            <button className="demo-secondary" onClick={start} disabled={busy}>
              Новый показ
            </button>
          )}
        </div>
      </header>
      <section className="demo-intro">
        <div>
          <p className="demo-eyebrow">ВЕСЬ ПРОЦЕСС · НА ОДНОМ ЭКРАНЕ</p>
          <h1>
            От сбора сырья
            <br />
            до готовой продукции
          </h1>
          <p>
            Покажите действия каждой роли, приёмку, лабораторию и движение
            остатков — без переключения аккаунтов.
          </p>
        </div>
        <aside>
          <b>Это отдельный учебный контур</b>
          <p>
            Реальные операции программы, изолированные учебные записи. Рабочие
            остатки и уведомления сотрудников не затрагиваются.
          </p>
        </aside>
      </section>
      {error && (
        <p className="demo-error" role="alert">
          {error}
        </p>
      )}
      {!ready ? (
        <p role="status">Открываем стенд…</p>
      ) : !account ? (
        <section className="demo-panel demo-auth">
          <h2>Войти на стенд</h2>
          <p>
            Используйте вход владельца или администратора. На стенде все роли
            переключаются автоматически.
          </p>
          <form onSubmit={login}>
            <label>
              Телефон
              <input name="phone" type="tel" autoComplete="username" required />
            </label>
            <label>
              Пароль
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <button disabled={busy}>Войти на стенд</button>
          </form>
        </section>
      ) : !run ? (
        <section className="demo-panel demo-start">
          <span className="demo-big-icon">→</span>
          <h2>Готовы к показу?</h2>
          <p>
            Сценарий уже заполнен примером: 20 т сырья → лаборатория → 19 т
            принято → мойка → сушка → бигбеги. Значения можно менять.
          </p>
          <button disabled={busy} onClick={start}>
            {busy ? "Готовим учебные объекты…" : "Начать демонстрацию"}
          </button>
        </section>
      ) : (
        <>
          <nav className="demo-timeline" aria-label="Этапы демонстрации">
            {stageNames.map((name, i) => {
              const at = stageIndices[i],
                next = stageIndices[i + 1] ?? 11,
                active = selected >= at && selected < next;
              return (
                <button
                  key={name}
                  disabled={current < at || busy}
                  aria-current={active ? "step" : undefined}
                  className={`${active ? "active" : ""} ${current >= next ? "done" : ""}`}
                  onClick={() => setInspect(current < next ? null : at)}
                >
                  <span>{current >= next ? "✓" : i + 1}</span>
                  {name}
                </button>
              );
            })}
          </nav>
          <div className="demo-layout">
            <section
              className="demo-panel demo-work"
              aria-label="Рабочее место роли"
            >
              <header>
                <p className="demo-eyebrow">
                  {current === 10
                    ? "ПОКАЗ ЗАВЕРШЁН"
                    : `ШАГ ${selected + 1} ИЗ 10`}
                </p>
                <span className="demo-role">{steps[selected][0]}</span>
              </header>
              <h2>{steps[selected][1]}</h2>
              {inspect !== null && inspect < current ? (
                <>
                  <p>
                    Этот этап уже выполнен. Его результаты сохранены и показаны
                    справа.
                  </p>
                  <button onClick={() => setInspect(null)}>
                    Продолжить текущий шаг
                  </button>
                </>
              ) : current === 10 ? (
                <>
                  <div className="demo-success">✓ Сырьё прошло весь путь</div>
                  <p>
                    Владелец видит остатки, показатели лабораторий и результат
                    каждого бигбега. Все учебные движения сохранены на стенде.
                  </p>
                  <button onClick={start} disabled={busy}>
                    Начать показ заново
                  </button>
                </>
              ) : (
                <DemoForm
                  key={current}
                  step={current}
                  trip={trip}
                  shipment={shipment}
                  state={state}
                  qrImage={run.qrImage}
                  busy={busy}
                  onSubmit={advance}
                />
              )}
            </section>
            <aside
              className="demo-panel demo-summary"
              aria-label="Экран владельца"
            >
              <div className="demo-summary-title">
                <h2>Владелец видит</h2>
                <span>Обновляется после действий</span>
              </div>
              <div className="demo-kpis">
                {Object.entries(stockNames).map(([kind, name]) => (
                  <article
                    key={kind}
                    className={kind === "FINISHED" ? "demo-kpi-green" : ""}
                  >
                    <small>{name}</small>
                    <b>
                      {kgAsTonnes(sum(kind))}
                      <span> т</span>
                    </b>
                  </article>
                ))}
                <article>
                  <small>Фактически принято</small>
                  <b>
                    {kgAsTonnes(trip?.acceptedWeightKg ?? 0)}
                    <span> т</span>
                  </b>
                </article>
              </div>
              {trip && (
                <section className="demo-record">
                  <h3>Отправка сборщика</h3>
                  <p>
                    {trip.number} · {statuses[trip.status] ?? trip.status}
                  </p>
                  <p>
                    <b>{kgAsTonnes(trip.weightKg)} т</b> · {trip.bagCount}{" "}
                    мешков
                  </p>
                  {trip.driver && (
                    <p>
                      Водитель: {trip.driver.driverPlate} ·{" "}
                      {trip.driver.driverPhone}
                    </p>
                  )}
                  {trip.laboratory && (
                    <LaboratoryResult laboratory={trip.laboratory} />
                  )}
                </section>
              )}
              {shipment && (
                <section className="demo-record">
                  <h3>Отправка на сушку</h3>
                  <p>
                    {shipment.number} ·{" "}
                    {statuses[shipment.status] ?? shipment.status}
                  </p>
                  <p>
                    {shipment.bagCount} бигбегов ·{" "}
                    {kgAsTonnes(shipment.weightKg)} т<br />
                    Средний вес: {kgAsTonnes(shipment.averageBagKg)} т
                  </p>
                  {shipment.laboratory && (
                    <DryingIntakeResult laboratory={shipment.laboratory} />
                  )}
                </section>
              )}
              {(state.batches ?? [])
                .filter(
                  (b: Row) => b.sourceType === "PRODUCTION" && b.bags?.length,
                )
                .map((batch: Row) => (
                  <section className="demo-record" key={batch.id}>
                    <h3>{stockNames[batch.state]}</h3>
                    {batch.bags.map((bag: Row) => (
                      <details key={bag.id}>
                        <summary>
                          Бигбег {bag.index}: {kgAsTonnes(bag.weightKg)} т —
                          лаборатория
                        </summary>
                        <DryingBagResult laboratory={bag.laboratory} />
                      </details>
                    ))}
                  </section>
                ))}
            </aside>
          </div>
          <section className="demo-panel demo-history">
            <h2>Что произошло</h2>
            <div className="demo-history-grid">
              <div>
                <h3>Шаги показа</h3>
                {!run.history.length && (
                  <p>Создайте первую отправку, чтобы начать.</p>
                )}
                {run.history.map((h: Row, i: number) => (
                  <p key={i}>
                    <span>✓</span>
                    <b>{steps[h.step][0]}</b> — {steps[h.step][1]}
                  </p>
                ))}
              </div>
              <div>
                <h3>Уведомления владельцу</h3>
                {!run.notices.length && (
                  <p>Уведомления появятся после первого действия.</p>
                )}
                {run.notices.map((n: Row) => (
                  <details key={n.id}>
                    <summary>{n.title}</summary>
                    <p>{n.body}</p>
                  </details>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
function NumberField({
  name,
  label,
  value,
  onChange,
  step = "0.01",
  min = "0",
}: {
  name: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  step?: string;
  min?: string;
}) {
  return (
    <label>
      {label}
      <input
        name={name}
        type="number"
        required
        min={min}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
function DemoForm({
  step,
  trip,
  shipment,
  state,
  qrImage,
  busy,
  onSubmit,
}: {
  step: number;
  trip: Row;
  shipment: Row;
  state: Row;
  qrImage: string;
  busy: boolean;
  onSubmit: (input: Row) => Promise<void>;
}) {
  const available = (state.stock ?? [])
    .filter(
      (s: Row) =>
        s.state === (step === 6 ? "RAW" : "WASHED") &&
        state.locations.find((l: Row) => l.id === s.locationId)?.kind ===
          "WAREHOUSE",
    )
    .reduce((n: number, s: Row) => n + Number(s._sum.remainingKg ?? 0), 0);
  const [values, set] = useState<Row>({
    weight: step >= 6 ? String(available / 1000) : "20",
    bagCount: step === 0 ? "40" : "20",
    phone: "+70000000001",
    plateNumber: "DEMO001",
    sedimentPercent: step === 5 ? "6" : "3",
    moisturePercent: step === 5 ? "37" : "35",
    colorPercent: "41",
    conductivity: "300",
    waterTransparent: true,
    colorCompliant: true,
    packagingCompliant: true,
  });
  const defaults = {
    sedimentPercent: "2",
    moisturePercent: "0.3",
    conductivity: "300",
    waterTransparent: true,
    colorCompliant: true,
    bulkDensity: "400",
  };
  const [bags, setBags] = useState<Row[]>([
    { weightKg: "500", laboratory: { ...defaults } },
    { weightKg: "525", laboratory: { ...defaults, sedimentPercent: "6" } },
    { weightKg: "500", laboratory: { ...defaults, moisturePercent: "1" } },
  ]);
  const [error, setError] = useState("");
  function update(name: string, value: unknown) {
    set((v) => ({ ...v, [name]: value }));
  }
  function bagUpdate(index: number, field: string, value: unknown) {
    setBags((rows) =>
      rows.map((b, i) =>
        i !== index
          ? b
          : field === "weightKg"
            ? { ...b, weightKg: value }
            : { ...b, laboratory: { ...b.laboratory, [field]: value } },
      ),
    );
  }
  function labFields(
    v: Row,
    change: (name: string, value: unknown) => void,
    output = false,
  ) {
    const numbers = output
      ? [
          ["sedimentPercent", "Осадок, %"],
          ["moisturePercent", "Влажность, %"],
          ["conductivity", "Электропроводность"],
          ["bulkDensity", "Насыпная плотность, г/см³"],
        ]
      : step === 5
        ? [
            ["sedimentPercent", "Осадок, %"],
            ["moisturePercent", "Влажность, %"],
            ["colorPercent", "Цвет, %"],
          ]
        : [
            ["sedimentPercent", "Осадок, %"],
            ["moisturePercent", "Влажность, %"],
            ["conductivity", "Электропроводность"],
          ];
    return (
      <div className="demo-fields">
        {numbers.map(([name, label]) => (
          <NumberField
            key={name}
            name={name}
            label={label}
            value={v[name]}
            onChange={(value) => change(name, value)}
          />
        ))}
        {(output || step === 8) &&
          [
            ["waterTransparent", "Прозрачность воды"],
            ["colorCompliant", "Цвет соответствует"],
            ...(!output ? [["packagingCompliant", "Качество упаковки"]] : []),
          ].map(([name, label]) => (
            <label key={name}>
              {label}
              <select
                value={String(v[name])}
                onChange={(e) => change(name, e.target.value === "true")}
              >
                <option value="true">Да</option>
                <option value="false">Нет</option>
              </select>
            </label>
          ))}
      </div>
    );
  }
  let preview: Row | undefined;
  try {
    if (step === 5)
      preview = calculateCollectionLaboratory(trip.weightKg, {
        sedimentPercent: values.sedimentPercent,
        moisturePercent: values.moisturePercent,
        colorPercent: values.colorPercent,
      });
    if (step === 8)
      preview = assessDryingIntake(shipment.weightKg, values as any);
  } catch {
    /* incomplete form: validation on submit */
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const input: Row =
        step === 0
          ? {
              weightKg: tonnesToKg(values.weight),
              bagCount: Number(values.bagCount),
            }
          : step === 1
            ? { phone: values.phone, plateNumber: values.plateNumber }
            : step === 5
              ? {
                  sedimentPercent: values.sedimentPercent,
                  moisturePercent: values.moisturePercent,
                  colorPercent: values.colorPercent,
                }
              : step === 6
                ? { weightKg: tonnesToKg(values.weight) }
                : step === 7
                  ? {
                      weightKg: tonnesToKg(values.weight),
                      bagCount: Number(values.bagCount),
                    }
                  : step === 8
                    ? {
                        sedimentPercent: values.sedimentPercent,
                        moisturePercent: values.moisturePercent,
                        conductivity: values.conductivity,
                        waterTransparent: values.waterTransparent,
                        colorCompliant: values.colorCompliant,
                        packagingCompliant: values.packagingCompliant,
                      }
                    : step === 9
                      ? { bags }
                      : {};
      await onSubmit(input);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <form onSubmit={submit} className="demo-action-form">
      {step === 0 && (
        <>
          <p>
            Сборщик выбирает мойку, указывает мешки и общий вес. Система создаёт
            QR для водителя.
          </p>
          <label>
            Мойка назначения
            <input value="Учебная мойка · Гелиос" readOnly />
          </label>
        </>
      )}
      {[0, 6, 7].includes(step) && (
        <div className="demo-fields">
          <NumberField
            name="weight"
            label="Общий вес, т"
            value={values.weight}
            step="0.000001"
            min="0.000001"
            onChange={(v) => update("weight", v)}
          />
          {step !== 6 && (
            <NumberField
              name="bagCount"
              label={step === 0 ? "Количество мешков" : "Количество бигбегов"}
              value={values.bagCount}
              step="1"
              min="1"
              onChange={(v) => update("bagCount", v)}
            />
          )}
        </div>
      )}
      {step === 1 && (
        <>
          <p>
            Водитель получает QR отправки и вводит госномер и телефон. Здесь
            кнопка использует QR этого учебного рейса — камера не нужна.
          </p>
          <img className="demo-qr" src={qrImage} alt="QR учебной отправки" />
          <div className="demo-fields">
            <label>
              Госномер
              <input
                required
                value={values.plateNumber}
                onChange={(e) => update("plateNumber", e.target.value)}
              />
            </label>
            <label>
              Телефон
              <input
                type="tel"
                required
                value={values.phone}
                onChange={(e) => update("phone", e.target.value)}
              />
            </label>
          </div>
          <p className="demo-hint">
            Учебный рейс: геолокация вашего устройства не запрашивается. Фоновое
            отслеживание показывается отдельно на телефоне водителя.
          </p>
        </>
      )}
      {step >= 2 && step <= 4 && (
        <>
          <div className="demo-driver">
            <span>{step === 2 ? "▣" : step === 3 ? "→" : "✓"}</span>
            <h3>{trip.number}</h3>
            <p>
              {kgAsTonnes(trip.weightKg)} т · {trip.bagCount} мешков
            </p>
            <p>
              {step === 2
                ? "Машина загружена. Водитель подтверждает загрузку."
                : step === 3
                  ? "Водитель начинает поездку. Мойка и владелец получают уведомление."
                  : "Машина доставлена. У мойки появляется приход, ожидающий лаборатории и подтверждения."}
            </p>
          </div>
        </>
      )}
      {step === 5 && (
        <>
          <p>
            Пример: осадок 6%, влажность 37%, цвет 41% — вычет 5%. Из 20 т
            принимается 19 т. Показатели можно изменить.
          </p>
          {labFields(values, update)}
          {preview && <LaboratoryResult laboratory={preview} />}
        </>
      )}
      {step === 6 && (
        <p>
          Доступно немытого: <b>{kgAsTonnes(available)} т</b>. Указанный объём
          списывается из немытого и поступает в мытое.
        </p>
      )}
      {step === 7 && (
        <>
          <label>
            Получатель
            <input value="Учебная сушка · СЭЗ" readOnly />
          </label>
          <p>
            Средний вес бигбега:{" "}
            <b>
              {kgAsTonnes(
                (Number(values.weight) * 1000) / Number(values.bagCount || 1),
              )}{" "}
              т
            </b>
            . После отправки остаток мойки уменьшается, на сушке ожидается
            приёмка.
          </p>
        </>
      )}
      {step === 8 && (
        <>
          <p>
            Осадок до 3%, влажность до 35%, электропроводность до 400.
            Несоответствие качеству возвращает весь вес на исходную мойку.
          </p>
          {labFields(values, update)}
          {preview && <DryingIntakeResult laboratory={preview} />}
        </>
      )}
      {step === 9 && shipment?.laboratory?.disposition === "REWORK" ? (
        <p className="demo-error">
          Партия возвращена на повторную мойку полным весом. Для демонстрации
          выпуска начните новый показ с успешной лабораторией приёмки сушки.
        </p>
      ) : (
        step === 9 && (
          <>
            <p>
              Отдельная лаборатория для каждого бигбега. В примере: первый — ГП,
              второй — некондиция, третий — повторная сушка. Можно изменить все
              показатели.
            </p>
            {bags.map((bag, index) => {
              let result: Row | undefined;
              try {
                result = assessDryingOutput(bag.laboratory);
              } catch {}
              return (
                <fieldset className="demo-bag" key={index}>
                  <legend>Бигбег {index + 1}</legend>
                  <label>
                    Вес бигбега
                    <select
                      value={bag.weightKg}
                      onChange={(e) =>
                        bagUpdate(index, "weightKg", e.target.value)
                      }
                    >
                      <option value="500">0,5 т (500 кг)</option>
                      <option value="525">0,525 т (525 кг)</option>
                    </select>
                  </label>
                  {labFields(
                    bag.laboratory,
                    (name, value) => bagUpdate(index, name, value),
                    true,
                  )}
                  {result && <DryingBagResult laboratory={result} />}
                </fieldset>
              );
            })}
            <button
              className="demo-secondary"
              type="button"
              onClick={() =>
                setBags((b) => [
                  ...b,
                  { weightKg: "500", laboratory: { ...defaults } },
                ])
              }
            >
              + Добавить бигбег
            </button>
            <p>
              Общий выпуск:{" "}
              {kgAsTonnes(bags.reduce((n, b) => n + Number(b.weightKg), 0))} т
            </p>
          </>
        )
      )}
      {error && (
        <p role="alert" className="demo-error">
          {error}
        </p>
      )}
      <button
        className="demo-primary"
        disabled={
          busy || (step === 9 && shipment?.laboratory?.disposition === "REWORK")
        }
      >
        {busy
          ? "Сохраняем…"
          : [
              "Сгенерировать QR",
              "Сканировать QR на стенде",
              "Загрузился",
              "Выехал",
              "Прибыл",
              "Подтвердить приход после лаборатории",
              "Создать мытое",
              "Отправить на сушку",
              "Подтвердить лабораторию сушки",
              "Создать выпуск",
            ][step]}{" "}
        <span>→</span>
      </button>
    </form>
  );
}
