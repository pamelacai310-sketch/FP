const state = {
  cdd: "passed",
  risk: "valid",
  planStatus: "draft",
  scenario: "neutral",
  snapshotAt: "",
  activeTarget: "overview",
  lastJumpType: "",
  assumptions: {
    inflationRate: 2.5,
    discountRate: 3.2,
    salaryGrowthRate: 4.0,
    protectionRatio: 40,
    growthRatio: 46,
    liquidityBuffer: 60,
    annualBudgetWarningRatio: 25,
  },
  reservations: new Set(["ASSET_POLICY_01"]),
  intents: {
    insurance: { status: "draft", id: "", amount: 0, premium: 0 },
    fund: { status: "draft", id: "", amount: 0, premium: 0 },
  },
  auditLogs: [],
};

const goals = [
  {
    id: "G_EDU_01",
    name: "子女教育",
    type: "教育目标",
    year: 2036,
    targetPv: 180,
    existingCover: 42,
    lockedCover: 0,
    hard: false,
  },
  {
    id: "G_RET_01",
    name: "退休养老",
    type: "长期增长目标",
    year: 2046,
    targetPv: 620,
    existingCover: 210,
    lockedCover: 0,
    hard: false,
  },
  {
    id: "G_PRO_01",
    name: "家庭保障",
    type: "硬性保障目标",
    year: 2026,
    targetPv: 520,
    existingCover: 140,
    lockedCover: 90,
    hard: true,
  },
  {
    id: "G_LEG_01",
    name: "财富传承",
    type: "长期传承目标",
    year: 2056,
    targetPv: 360,
    existingCover: 80,
    lockedCover: 0,
    hard: true,
  },
];

const assets = [
  {
    id: "ASSET_CASH_01",
    name: "活期与现金管理",
    source: "CRM / 存款系统",
    value: 126,
    locked: 0,
    target: "流动性",
  },
  {
    id: "ASSET_POLICY_01",
    name: "终身寿保单摘要",
    source: "保单系统",
    value: 230,
    locked: 90,
    target: "家庭保障",
  },
  {
    id: "ASSET_FUND_01",
    name: "混合基金持仓",
    source: "基金持仓系统",
    value: 186,
    locked: 0,
    target: "退休养老",
  },
  {
    id: "ASSET_BOND_01",
    name: "债券增强组合",
    source: "基金持仓系统",
    value: 84,
    locked: 20,
    target: "子女教育",
  },
];

const workflow = [
  ["draft", "生成规划快照", "客户、家庭、资产、CDD、风险测评"],
  ["aggregated", "聚合目标", "教育、养老、保障、传承写入 GoalRegistry"],
  ["simulated", "运行配置测算", "输出保障桶、增长桶、流动桶"],
  ["saved", "保存方案", "生成 AllocationVersion 与 AssumptionVersion"],
  ["client_confirmed", "客户确认", "形成 CustomerConfirmation 留痕"],
  ["intent_created", "创建意向", "保险/基金预校验与外部跳转"],
];

const evidence = [
  ["PlanningSnapshot", "客户、家庭、资产、负债、CDD、风险测评快照"],
  ["GoalVersion", "目标负债表版本与目标缺口"],
  ["AllocationVersion", "资金桶、产品映射与情景参数"],
  ["AssumptionVersion", "通胀率、折现率、预算阈值"],
  ["ProductIntent", "保险/基金意向单与预校验结果"],
  ["DisclosureRecord", "风险提示、免责声明版本"],
  ["CustomerConfirmation", "客户确认记录"],
  ["JumpRecord", "跳转外部系统记录"],
  ["ExecutionReturn", "外部系统状态回写结果"],
];

const errorCodes = [
  ["CDD_EXPIRED", "CDD过期时禁止创建产品意向"],
  ["RISK_PROFILE_EXPIRED", "风险测评过期时禁止基金意向"],
  ["DUPLICATE_ASSET_LOCK", "同一资产不能重复占用"],
  ["EXTERNAL_SYSTEM_TIMEOUT", "允许保存意向草稿并提示重试"],
  ["SNAPSHOT_STALE", "数据变化后标记需重算"],
  ["CALLBACK_INVALID", "回写验签失败时拒绝处理"],
];

const planOrder = [
  "draft",
  "aggregated",
  "simulated",
  "saved",
  "client_confirmed",
  "intent_created",
  "partially_executed",
  "executed",
];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function money(value) {
  return `${Number(value).toFixed(value >= 100 ? 0 : 1)}万`;
}

function nowLabel() {
  const date = new Date();
  const pad = (num) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function netGap(goal) {
  return Math.max(goal.targetPv - goal.existingCover - goal.lockedCover, 0);
}

function totalNetGap() {
  return goals.reduce((sum, goal) => sum + netGap(goal), 0);
}

function availableAssets() {
  return assets.reduce((sum, asset) => sum + Math.max(asset.value - asset.locked, 0), 0);
}

function scenarioReturnRate() {
  return {
    conservative: 3.2,
    neutral: 4.8,
    growth: 6.2,
  }[state.scenario];
}

function allocation() {
  const hardGap = goals.filter((goal) => goal.hard).reduce((sum, goal) => sum + netGap(goal), 0);
  const growthGap = goals.filter((goal) => !goal.hard).reduce((sum, goal) => sum + netGap(goal), 0);
  const protection = hardGap * (state.assumptions.protectionRatio / 100);
  const growth = growthGap * (state.assumptions.growthRatio / 100);
  const liquidity = netGap(goals[0]) * 0.22 + state.assumptions.liquidityBuffer;
  return {
    protection,
    growth,
    liquidity,
    total: protection + growth + liquidity,
  };
}

function annualBudgetPressure() {
  const annualContribution = allocation().total * 0.052;
  return (annualContribution / 180) * 100;
}

function setPlanStatus(nextStatus) {
  if (planOrder.indexOf(nextStatus) >= planOrder.indexOf(state.planStatus)) {
    state.planStatus = nextStatus;
  }
}

function addAudit(action, detail, result = "成功", errorCode = "") {
  state.auditLogs.unshift({
    id: `AUD_${String(Date.now()).slice(-8)}`,
    time: nowLabel(),
    action,
    detail,
    result,
    errorCode,
  });
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2400);
}

function statusClass(type, value) {
  if (type === "cdd") {
    if (value === "passed") return "ok";
    if (value === "high_risk") return "warn";
    return "danger";
  }
  if (type === "risk") {
    return value === "valid" ? "ok" : "danger";
  }
  if (value === "draft") return "warn";
  if (["failed", "precheck_failed"].includes(value)) return "danger";
  return "info";
}

function gate() {
  const cddBlocks = {
    passed: "",
    expired: "CDD过期，禁止创建保险/基金意向。",
    failed: "CDD未通过，禁止展示产品建议和创建意向。",
    high_risk: "CDD高风险，产品意向需进入人工审批。",
    unknown: "CDD状态未知，允许测算但禁止产品意向。",
  };
  const riskBlocks = {
    valid: "",
    expired: "风险测评过期，禁止基金意向。",
    missing: "风险测评缺失，禁止基金意向。",
    mismatch: "风险等级不匹配，禁止基金意向。",
  };
  return {
    insuranceAllowed: state.cdd === "passed",
    fundAllowed: state.cdd === "passed" && state.risk === "valid",
    cddMessage: cddBlocks[state.cdd],
    riskMessage: riskBlocks[state.risk],
  };
}

function renderStatusRow() {
  $("#statusRow").innerHTML = [
    `<span class="chip ${statusClass("cdd", state.cdd)}">CDD ${state.cdd}</span>`,
    `<span class="chip ${statusClass("risk", state.risk)}">风险 ${state.risk}</span>`,
    `<span class="chip ${statusClass("status", state.planStatus)}">${state.planStatus}</span>`,
  ].join("");
}

function renderOverview() {
  const alloc = allocation();
  const pressure = annualBudgetPressure();
  $("#snapshotTime").textContent = state.snapshotAt ? `snapshot_id SNP_20260626 · ${state.snapshotAt}` : "未生成快照";
  $("#planStatusText").textContent = state.planStatus;

  const metrics = [
    ["总目标净缺口", money(totalNetGap()), "target_pv - existing_cover - locked_cover", "target"],
    ["可用资产", money(availableAssets()), "realizable_value - locked_value", "wallet"],
    ["建议配置规模", money(alloc.total), "保障桶 + 增长桶 + 流动桶", "pie-chart"],
    ["年度预算压力", `${pressure.toFixed(1)}%`, pressure > state.assumptions.annualBudgetWarningRatio ? "超过预警阈值" : "低于预警阈值", "activity"],
  ];

  $("#metricGrid").innerHTML = metrics
    .map(
      ([label, value, note, icon]) => `
        <article class="metric-card">
          <div class="metric-label">
            <span>${label}</span>
            <i data-lucide="${icon}"></i>
          </div>
          <strong>${value}</strong>
          <small>${note}</small>
        </article>
      `,
    )
    .join("");

  const matchedIndex = workflow.findIndex(([status]) => status === state.planStatus);
  const currentIndex = matchedIndex >= 0 ? matchedIndex : workflow.length - 1;
  const statusIndex = planOrder.indexOf(state.planStatus);
  $("#workflowStepper").innerHTML = workflow
    .map(([status, name, copy], index) => {
      const stepStatusIndex = planOrder.indexOf(status);
      const isDone = statusIndex >= stepStatusIndex && statusIndex > 0;
      const isCurrent = index === currentIndex || status === state.planStatus;
      return `
        <div class="step-item ${isDone ? "done" : ""} ${isCurrent ? "current" : ""}">
          <span class="step-index">${isDone ? "✓" : index + 1}</span>
          <div class="step-copy">
            <strong>${name}</strong>
            <span>${copy}</span>
          </div>
          <span class="step-state">${isDone ? "完成" : isCurrent ? "当前" : "待处理"}</span>
        </div>
      `;
    })
    .join("");

  renderGateSummary();
}

function renderGateSummary() {
  const currentGate = gate();
  const messages = [];
  if (!currentGate.cddMessage && !currentGate.riskMessage) {
    messages.push(`<div class="gate-message ok">准入通过：允许测算、产品展示、保险意向与基金意向。</div>`);
  }
  if (currentGate.cddMessage) {
    const tone = state.cdd === "high_risk" ? "warn" : "danger";
    messages.push(`<div class="gate-message ${tone}">${currentGate.cddMessage}</div>`);
  }
  if (currentGate.riskMessage) {
    messages.push(`<div class="gate-message danger">${currentGate.riskMessage}</div>`);
  }
  $("#gateSummary").innerHTML = messages.join("");
}

function renderGoals() {
  $("#goalList").innerHTML = goals
    .map((goal) => {
      const cover = goal.existingCover + goal.lockedCover;
      const coverage = Math.min((cover / goal.targetPv) * 100, 100);
      return `
        <article class="goal-card">
          <div class="goal-head">
            <div>
              <strong>${goal.name}</strong>
              <span>${goal.type} · 目标年份 ${goal.year}</span>
            </div>
            <span class="chip ${netGap(goal) === 0 ? "ok" : goal.hard ? "warn" : "info"}">${netGap(goal) === 0 ? "已覆盖" : "有缺口"}</span>
          </div>
          <div class="progress-line" style="--value:${coverage}%"><span></span></div>
          <div class="goal-stats">
            <div class="stat-cell">
              <span>目标现值</span>
              <strong>${money(goal.targetPv)}</strong>
            </div>
            <div class="stat-cell">
              <span>已有覆盖</span>
              <strong>${money(cover)}</strong>
            </div>
            <div class="stat-cell">
              <span>净缺口</span>
              <strong>${money(netGap(goal))}</strong>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderAllocation() {
  const alloc = allocation();
  const maxBucket = Math.max(alloc.protection, alloc.growth, alloc.liquidity, 1);
  const pressure = annualBudgetPressure();
  const pressureTone = pressure > state.assumptions.annualBudgetWarningRatio ? "warn" : "ok";

  $("#bucketBars").innerHTML = [
    ["保障桶", "protection", alloc.protection],
    ["增长桶", "growth", alloc.growth],
    ["流动桶", "liquidity", alloc.liquidity],
  ]
    .map(
      ([label, cls, value]) => `
        <div class="bucket-row">
          <span class="bucket-name">${label}</span>
          <div class="bucket-track">
            <div class="bucket-fill ${cls}" style="--value:${(value / maxBucket) * 100}%"></div>
          </div>
          <span class="bucket-value">${money(value)}</span>
        </div>
      `,
    )
    .join("");

  $("#budgetPanel").innerHTML = `
    <div class="budget-ring" style="--ring:${Math.min(pressure, 50) * 7.2}deg">
      <div class="budget-ring-inner">
        <strong>${pressure.toFixed(1)}%</strong>
        <span>年度预算压力</span>
      </div>
    </div>
    <p class="budget-copy">
      ${pressureTone === "warn" ? "预算压力超过运营阈值，保存方案前需要风险提示留痕。" : "预算压力处于阈值内，可进入客户确认。"}
      情景假设收益率 ${scenarioReturnRate().toFixed(1)}%。
    </p>
  `;

  $("#assumptionList").innerHTML = [
    ["inflationRate", "通胀率", 0, 8, 0.1, "%"],
    ["discountRate", "折现率", 0, 8, 0.1, "%"],
    ["salaryGrowthRate", "工资增长率", 0, 10, 0.1, "%"],
    ["protectionRatio", "保障桶比例", 20, 70, 1, "%"],
    ["growthRatio", "增长桶比例", 20, 70, 1, "%"],
    ["liquidityBuffer", "流动性缓冲", 20, 120, 1, "万"],
  ]
    .map(
      ([key, label, min, max, step, unit]) => `
        <label class="assumption-row">
          <span class="assumption-head">
            <span>${label}</span>
            <strong>${state.assumptions[key]}${unit}</strong>
          </span>
          <input type="range" min="${min}" max="${max}" step="${step}" value="${state.assumptions[key]}" data-assumption="${key}" />
        </label>
      `,
    )
    .join("");

  $("#assetList").innerHTML = assets
    .map((asset) => {
      const available = Math.max(asset.value - asset.locked, 0);
      const reserved = state.reservations.has(asset.id);
      return `
        <div class="asset-row">
          <div class="asset-top">
            <div>
              <strong>${asset.name}</strong>
              <div class="asset-meta">${asset.source} · 映射 ${asset.target}</div>
            </div>
            <span class="asset-value">${money(available)}</span>
          </div>
          <div class="asset-actions">
            <button class="mini-button ${reserved ? "active" : ""}" type="button" data-lock-asset="${asset.id}">
              ${reserved ? "已占用" : "创建占用"}
            </button>
            <span class="chip ${asset.locked > 0 ? "warn" : "ok"}">locked ${money(asset.locked)}</span>
          </div>
        </div>
      `;
    })
    .join("");

  $("#productList").innerHTML = [
    ["保险", "终身寿 / 年金险意向", "目标映射：家庭保障、财富传承 · 正式条款以保险系统为准"],
    ["基金", "稳健增长组合A / 债券增强组合B", "目标映射：教育、养老 · 适当性以基金系统为准"],
  ]
    .map(
      ([kind, title, meta]) => `
        <div class="product-row">
          <div class="product-top">
            <div>
              <strong>${title}</strong>
              <div class="product-meta">${meta}</div>
            </div>
            <span class="chip info">${kind}</span>
          </div>
        </div>
      `,
    )
    .join("");
}

function renderIntents() {
  const currentGate = gate();
  $("#intentGateLabel").textContent = currentGate.insuranceAllowed && currentGate.fundAllowed ? "预校验可发起" : "存在拦截";
  const insurance = state.intents.insurance;
  const fund = state.intents.fund;
  const cards = [
    {
      key: "insurance",
      name: "InsuranceIntent",
      copy: "保险预校验、深链接跳转、保单状态回写",
      allowed: currentGate.insuranceAllowed,
      block: currentGate.cddMessage || "",
      intent: insurance,
      stats: [
        ["建议保额", money(allocation().protection)],
        ["年缴预算", money(allocation().protection * 0.07)],
        ["状态", insurance.status],
      ],
    },
    {
      key: "fund",
      name: "FundIntent",
      copy: "基金适当性预校验、交易跳转、确认回写",
      allowed: currentGate.fundAllowed,
      block: currentGate.cddMessage || currentGate.riskMessage || "",
      intent: fund,
      stats: [
        ["建议投入", money(allocation().growth)],
        ["定投预算", money(allocation().growth * 0.045)],
        ["状态", fund.status],
      ],
    },
  ];

  $("#intentGrid").innerHTML = cards
    .map(
      (card) => `
        <article class="intent-card">
          <div class="intent-head">
            <div>
              <strong>${card.name}</strong>
              <span>${card.copy}</span>
            </div>
            <span class="chip ${card.allowed ? statusClass("status", card.intent.status) : "danger"}">${card.allowed ? card.intent.status : "blocked"}</span>
          </div>
          ${card.block ? `<div class="gate-message danger">${card.block}</div>` : ""}
          <div class="intent-stats">
            ${card.stats
              .map(
                ([label, value]) => `
                  <div class="stat-cell">
                    <span>${label}</span>
                    <strong>${value}</strong>
                  </div>
                `,
              )
              .join("")}
          </div>
          <div class="intent-actions">
            <button class="secondary-action" type="button" data-create-intent="${card.key}" ${card.allowed ? "" : "disabled"}>
              <i data-lucide="file-plus-2"></i>
              <span>创建意向</span>
            </button>
            <button class="primary-action" type="button" data-jump-intent="${card.key}" ${card.allowed ? "" : "disabled"}>
              <i data-lucide="external-link"></i>
              <span>跳转系统</span>
            </button>
          </div>
        </article>
      `,
    )
    .join("");
}

function renderAudit() {
  $("#evidenceGrid").innerHTML = evidence
    .map(
      ([name, detail]) => `
        <article class="evidence-card">
          <span>${name}</span>
          <strong>${name === "PlanningSnapshot" ? state.snapshotAt || "未生成" : "可追溯"}</strong>
          <em>${detail}</em>
        </article>
      `,
    )
    .join("");

  $("#auditCount").textContent = `${state.auditLogs.length} 条`;
  $("#auditList").innerHTML =
    state.auditLogs.length > 0
      ? state.auditLogs
          .map(
            (log) => `
              <div class="audit-row">
                <div class="audit-top">
                  <strong>${log.action}</strong>
                  <span class="audit-time">${log.time}</span>
                </div>
                <div class="audit-detail">
                  ${log.detail} · result=${log.result}${log.errorCode ? ` · error_code=${log.errorCode}` : ""}
                </div>
              </div>
            `,
          )
          .join("")
      : `<div class="gate-message warn">暂无操作日志。</div>`;

  $("#errorGrid").innerHTML = errorCodes
    .map(
      ([code, desc]) => `
        <div class="error-row">
          <strong>${code}</strong>
          <span>${desc}</span>
        </div>
      `,
    )
    .join("");
}

function renderAll() {
  renderStatusRow();
  renderOverview();
  renderGoals();
  renderAllocation();
  renderIntents();
  renderAudit();
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

function navigate(target) {
  state.activeTarget = target;
  $$(".screen").forEach((screen) => screen.classList.toggle("active", screen.id === `screen-${target}`));
  $$(".bottom-nav button").forEach((button) => button.classList.toggle("active", button.dataset.target === target));
}

function generateSnapshot() {
  state.snapshotAt = nowLabel();
  state.planStatus = "draft";
  addAudit("生成规划快照", "读取 CRM、CDD、风险测评、保单与基金持仓摘要");
  showToast("规划快照已生成");
  renderAll();
}

function aggregateGoals() {
  if (!state.snapshotAt) {
    generateSnapshot();
  }
  setPlanStatus("aggregated");
  addAudit("聚合目标", "四类目标写入 GoalRegistry");
  showToast("目标已聚合");
  renderAll();
}

function runSimulation() {
  if (!state.snapshotAt) {
    generateSnapshot();
  }
  setPlanStatus("simulated");
  addAudit("运行配置测算", `scenario=${state.scenario}, total=${money(allocation().total)}`);
  showToast("配置测算完成");
  renderAll();
}

function savePlan() {
  if (planOrder.indexOf(state.planStatus) < planOrder.indexOf("simulated")) {
    showToast("请先运行配置测算");
    addAudit("保存方案", "未完成测算，保存被拦截", "失败", "SNAPSHOT_STALE");
    renderAll();
    return;
  }
  setPlanStatus("saved");
  addAudit("保存方案", "生成 AllocationVersion 与 AssumptionVersion");
  showToast("方案已保存");
  renderAll();
}

function confirmPlan() {
  if (planOrder.indexOf(state.planStatus) < planOrder.indexOf("saved")) {
    showToast("请先保存方案");
    return;
  }
  setPlanStatus("client_confirmed");
  addAudit("客户确认", "保存 CustomerConfirmation 和披露版本");
  showToast("客户确认已留痕");
  renderAll();
}

function createIntent(type) {
  const currentGate = gate();
  const allowed = type === "insurance" ? currentGate.insuranceAllowed : currentGate.fundAllowed;
  if (!allowed) {
    const errorCode = type === "fund" && state.risk !== "valid" ? "RISK_PROFILE_EXPIRED" : "CDD_EXPIRED";
    addAudit(`创建${type === "insurance" ? "保险" : "基金"}意向`, "准入规则拦截", "失败", errorCode);
    showToast("准入状态不满足，意向创建被拦截");
    renderAll();
    return;
  }
  if (planOrder.indexOf(state.planStatus) < planOrder.indexOf("client_confirmed")) {
    showToast("请先完成客户确认");
    return;
  }
  state.intents[type] = {
    status: "precheck_passed",
    id: `${type === "insurance" ? "INS" : "FUND"}_INTENT_${String(Date.now()).slice(-5)}`,
    amount: type === "insurance" ? allocation().protection : allocation().growth,
    premium: type === "insurance" ? allocation().protection * 0.07 : allocation().growth * 0.045,
  };
  setPlanStatus("intent_created");
  addAudit(`创建${type === "insurance" ? "保险" : "基金"}意向`, `${state.intents[type].id} 预校验通过`);
  showToast("意向单已创建");
  renderAll();
}

function jumpIntent(type) {
  if (state.intents[type].status === "draft") {
    createIntent(type);
  }
  if (state.intents[type].status === "draft") return;

  state.intents[type].status = "redirected";
  state.lastJumpType = type;
  addAudit(`跳转${type === "insurance" ? "保险" : "基金"}系统`, `${state.intents[type].id} 携带上下文跳转`);
  renderAll();

  const payload = {
    requestId: `REQ${Date.now()}`,
    idempotencyKey: `${type}_${state.intents[type].id}`,
    customerId: "C10001",
    advisorId: "A10001",
    snapshotId: "SNP_20260626",
    planId: "PLAN_001",
    intentId: state.intents[type].id,
    channel: "h5",
    targetSystem: type === "insurance" ? "insurance-application" : "fund-trading",
    amount: Number(state.intents[type].amount.toFixed(2)),
    disclosureVersion: "DISC_2026_06",
  };

  $("#jumpTitle").textContent = type === "insurance" ? "跳转保险系统" : "跳转基金系统";
  $("#jumpPayload").textContent = JSON.stringify(payload, null, 2);
  $("#jumpDialog").showModal();
  if (window.lucide) window.lucide.createIcons();
}

function mockCallback() {
  const type = state.lastJumpType;
  if (!type) return;
  state.intents[type].status = type === "insurance" ? "effective" : "confirmed";
  const allIntentDone = state.intents.insurance.status === "effective" && state.intents.fund.status === "confirmed";
  setPlanStatus(allIntentDone ? "executed" : "partially_executed");
  addAudit("外部系统回写", `${state.intents[type].id} status=${state.intents[type].status}`);
  $("#jumpDialog").close();
  showToast("回写已处理");
  renderAll();
}

function handleAssetLock(assetId) {
  if (state.reservations.has(assetId)) {
    addAudit("创建资产占用", `${assetId} 重复占用被拦截`, "失败", "DUPLICATE_ASSET_LOCK");
    showToast("同一资产不能重复占用");
    renderAll();
    return;
  }
  state.reservations.add(assetId);
  addAudit("创建资产占用", `${assetId} reserved`);
  showToast("资产占用已创建");
  renderAll();
}

function bindEvents() {
  $(".bottom-nav").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-target]");
    if (button) navigate(button.dataset.target);
  });

  $("#syncSnapshotBtn").addEventListener("click", generateSnapshot);
  $("#aggregateGoalsBtn").addEventListener("click", aggregateGoals);
  $("#runSimulationBtn").addEventListener("click", runSimulation);
  $("#savePlanBtn").addEventListener("click", savePlan);
  $("#confirmPlanBtn").addEventListener("click", confirmPlan);
  $("#exportAuditBtn").addEventListener("click", () => {
    addAudit("生成审计证据包", "AuditEvidenceBundle 已归档");
    showToast("审计证据包已生成");
    renderAll();
  });

  $("#cddSelect").addEventListener("change", (event) => {
    state.cdd = event.target.value;
    addAudit("更新CDD状态", `cdd=${state.cdd}`);
    renderAll();
  });

  $("#riskSelect").addEventListener("change", (event) => {
    state.risk = event.target.value;
    addAudit("更新风险测评状态", `risk_profile=${state.risk}`);
    renderAll();
  });

  $("#scenarioControl").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-scenario]");
    if (!button) return;
    state.scenario = button.dataset.scenario;
    $$("#scenarioControl button").forEach((item) => item.classList.toggle("active", item === button));
    addAudit("切换测算情景", `scenario=${state.scenario}`);
    renderAll();
  });

  document.addEventListener("input", (event) => {
    const input = event.target.closest("input[data-assumption]");
    if (!input) return;
    state.assumptions[input.dataset.assumption] = Number(input.value);
    renderAll();
  });

  document.addEventListener("click", (event) => {
    const createButton = event.target.closest("button[data-create-intent]");
    const jumpButton = event.target.closest("button[data-jump-intent]");
    const lockButton = event.target.closest("button[data-lock-asset]");
    if (createButton) createIntent(createButton.dataset.createIntent);
    if (jumpButton) jumpIntent(jumpButton.dataset.jumpIntent);
    if (lockButton) handleAssetLock(lockButton.dataset.lockAsset);
  });

  $("#closeDialogBtn").addEventListener("click", () => $("#jumpDialog").close());
  $("#mockCallbackBtn").addEventListener("click", mockCallback);
}

function init() {
  bindEvents();
  generateSnapshot();
  renderAll();
}

window.addEventListener("DOMContentLoaded", init);
