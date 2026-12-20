"use strict";
/*
 * Moni static + schema validation (Node.js, no dependencies).
 *
 * Checks:
 *  1. sample-report.json conforms to the moni-report schema.
 *  2. The SAMPLE_REPORT embedded in index.html is identical to sample-report.json.
 *  3. index.html references no external resources (offline, single file).
 *  4. collect.ps1 is UTF-16LE with BOM, emits every schema key, and contains
 *     no network-sending commands (read-only collector). On Windows,
 *     a live run in a temp dir produces a schema-valid report.
 *  5. collect.bat is ASCII-only, calls collect.ps1 and pauses.
 *  6. README.md documents the Moni / BIOSMAN split.
 *  7. collect.sh (Linux) emits every schema key, contains no network or
 *     system-changing commands, passes bash -n, and — on Linux — a live
 *     run in a temp dir produces a schema-valid report.
 *  8. Viewer features: I18N symmetry, diff comparison, masked share export.
 *  9. collect-mac.sh (macOS) emits every schema key, contains no network
 *     or system-changing commands and passes bash -n. The macOS sample
 *     and, on macOS, a live report from a temp dir conform to the schema.
 */
const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const root = path.join(__dirname, "..");
const bash = process.platform === "darwin" ? "/bin/bash" : "bash";
let failures = 0;
function check(name, cond, detail) {
  if (cond) { console.log("PASS | " + name); }
  else { failures++; console.log("FAIL | " + name + (detail ? " | " + detail : "")); }
}
const isNil = (v) => v === null || v === undefined;
const isNStr = (v) => isNil(v) || typeof v === "string";
const isNNum = (v) => isNil(v) || (typeof v === "number" && Number.isFinite(v));

function validateReport(rep) {
  const errs = [];
  const need = (cond, msg) => { if (!cond) errs.push(msg); };
  need(rep && typeof rep === "object", "report must be an object");
  if (!rep || typeof rep !== "object") return errs;
  need(rep.format === "moni-report", "format must be 'moni-report'");
  need(rep.version === 1, "version must be 1");
  need(typeof rep.collectedAt === "string", "collectedAt must be a string");
  need(typeof rep.collector === "string", "collector must be a string");
  need(typeof rep.sampleData === "boolean", "sampleData must be a boolean");

  const s = rep.system || {};
  ["computerName", "manufacturer", "model", "osName", "osVersion", "osBuild"].forEach((k) => need(isNStr(s[k]), "system." + k));
  need(isNNum(s.uptimeSeconds), "system.uptimeSeconds");

  const c = rep.cpu || {};
  need(isNStr(c.name), "cpu.name");
  ["cores", "logicalProcessors", "maxClockMHz"].forEach((k) => need(isNNum(c[k]), "cpu." + k));

  const m = rep.memory || {};
  need(isNNum(m.totalBytes), "memory.totalBytes");
  need(Array.isArray(m.modules), "memory.modules must be an array");
  (m.modules || []).forEach((mod, i) => {
    need(isNNum(mod.capacityBytes), "memory.modules[" + i + "].capacityBytes");
    need(isNStr(mod.type), "memory.modules[" + i + "].type");
    need(isNNum(mod.speedMHz), "memory.modules[" + i + "].speedMHz");
    need(isNStr(mod.manufacturer), "memory.modules[" + i + "].manufacturer");
    need(isNStr(mod.partNumber), "memory.modules[" + i + "].partNumber");
  });

  need(Array.isArray(rep.gpus), "gpus must be an array");
  (rep.gpus || []).forEach((g, i) => {
    need(isNStr(g.name), "gpus[" + i + "].name");
    need(isNNum(g.vramBytes), "gpus[" + i + "].vramBytes");
    need(isNStr(g.driverVersion), "gpus[" + i + "].driverVersion");
  });

  const mb = rep.motherboard || {};
  ["manufacturer", "product", "biosVersion", "biosDate"].forEach((k) => need(isNStr(mb[k]), "motherboard." + k));

  const st = rep.storage || {};
  need(Array.isArray(st.physical), "storage.physical must be an array");
  (st.physical || []).forEach((d, i) => {
    need(isNStr(d.model), "storage.physical[" + i + "].model");
    need(isNNum(d.sizeBytes), "storage.physical[" + i + "].sizeBytes");
    need(isNStr(d.mediaType), "storage.physical[" + i + "].mediaType");
    need(isNStr(d.busType), "storage.physical[" + i + "].busType");
    if (!isNil(d.smart)) {
      const sm = d.smart;
      need(typeof sm === "object", "storage.physical[" + i + "].smart must be an object or null");
      need(isNStr(sm.status), "storage.physical[" + i + "].smart.status");
      need(isNNum(sm.temperatureC), "storage.physical[" + i + "].smart.temperatureC");
      need(isNNum(sm.powerOnHours), "storage.physical[" + i + "].smart.powerOnHours");
      need(isNNum(sm.powerOnCount), "storage.physical[" + i + "].smart.powerOnCount");
      need(isNNum(sm.wearPercent), "storage.physical[" + i + "].smart.wearPercent");
      need(isNNum(sm.sparePercent), "storage.physical[" + i + "].smart.sparePercent");
      need(isNNum(sm.totalWrittenBytes), "storage.physical[" + i + "].smart.totalWrittenBytes");
      if (!isNil(sm.unavailableReasons)) {
        const reasons = sm.unavailableReasons;
        const reasonFields = ["status", "temperatureC", "powerOnHours", "powerOnCount", "wearPercent", "sparePercent", "totalWrittenBytes"];
        const reasonCodes = ["not-reported", "platform-not-exposed", "smartctl-missing", "smartctl-read-failed", "windows-api-unavailable", "windows-counter-read-failed"];
        need(typeof reasons === "object" && !Array.isArray(reasons), "storage.physical[" + i + "].smart.unavailableReasons must be an object or null");
        if (typeof reasons === "object" && !Array.isArray(reasons)) {
          Object.keys(reasons).forEach((key) => {
            need(reasonFields.includes(key), "storage.physical[" + i + "].smart.unavailableReasons has unknown field " + key);
            need(reasonCodes.includes(reasons[key]), "storage.physical[" + i + "].smart.unavailableReasons." + key);
          });
        }
      }
    }
  });
  need(Array.isArray(st.logical), "storage.logical must be an array");
  (st.logical || []).forEach((d, i) => {
    need(isNStr(d.drive), "storage.logical[" + i + "].drive");
    need(isNStr(d.label), "storage.logical[" + i + "].label");
    need(isNStr(d.fileSystem), "storage.logical[" + i + "].fileSystem");
    need(isNNum(d.totalBytes), "storage.logical[" + i + "].totalBytes");
    need(isNNum(d.freeBytes), "storage.logical[" + i + "].freeBytes");
  });

  need(Array.isArray(rep.network), "network must be an array");
  (rep.network || []).forEach((n, i) => {
    need(isNStr(n.name), "network[" + i + "].name");
    need(isNStr(n.description), "network[" + i + "].description");
    need(isNStr(n.status), "network[" + i + "].status");
    need(Array.isArray(n.ipv4) && n.ipv4.every((x) => typeof x === "string"), "network[" + i + "].ipv4");
    need(Array.isArray(n.ipv6) && n.ipv6.every((x) => typeof x === "string"), "network[" + i + "].ipv6");
    need(isNStr(n.macAddress), "network[" + i + "].macAddress");
    need(isNNum(n.linkSpeedMbps), "network[" + i + "].linkSpeedMbps");
  });

  need(Array.isArray(rep.displays), "displays must be an array");
  (rep.displays || []).forEach((d, i) => {
    need(isNStr(d.name), "displays[" + i + "].name");
    need(isNNum(d.width), "displays[" + i + "].width");
    need(isNNum(d.height), "displays[" + i + "].height");
    need(isNNum(d.refreshRateHz), "displays[" + i + "].refreshRateHz");
  });

  if (!isNil(rep.battery)) {
    const b = rep.battery;
    need(isNNum(b.chargePercent), "battery.chargePercent");
    need(isNStr(b.status), "battery.status");
    need(isNNum(b.designCapacityMWh), "battery.designCapacityMWh");
    need(isNNum(b.fullChargeCapacityMWh), "battery.fullChargeCapacityMWh");
  }

  need(Array.isArray(rep.peripherals), "peripherals must be an array");
  (rep.peripherals || []).forEach((p, i) => {
    need(isNStr(p.name), "peripherals[" + i + "].name");
    need(isNStr(p.description), "peripherals[" + i + "].description");
  });
  return errs;
}

const collectorOptions = { stdio: "ignore", timeout: 60000 };
const runBashCollector = (script) => execFileSync(bash, [script], collectorOptions);

function validateLiveCollector(scriptPath, run, collector = path.basename(scriptPath)) {
  const name = path.basename(scriptPath);
  const label = name + " live run produces a schema-valid report";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "moni-collect-"));
  try {
    const scriptDir = path.join(tmp, "Moni (test & data)");
    fs.mkdirSync(scriptDir);
    const script = path.join(scriptDir, name);
    fs.copyFileSync(scriptPath, script);
    run(script, tmp);
    const json = fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8");
    const live = JSON.parse(json.replace(/^\uFEFF/, ""));
    const errors = validateReport(live);
    check(label, errors.length === 0, errors.join("; "));
    check(name + " report contains real data from " + collector,
      live?.sampleData === false && typeof live.collector === "string" && live.collector.includes(collector));
  } catch (e) {
    // Parse errors can include report contents; log only the error type or code.
    check(label, false, String(e.code ?? e.signal ?? e.status ?? e.name));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function validateBashScript(scriptPath) {
  if (process.platform === "win32") return;
  const name = path.basename(scriptPath);
  check(name + " is executable", (fs.statSync(scriptPath).mode & 0o111) !== 0);
  const label = name + " passes bash -n";
  try {
    execFileSync(bash, ["-n", scriptPath], { stdio: "pipe" });
    check(label, true);
  } catch (e) {
    check(label, false, String(e.stderr || e).slice(0, 200));
  }
}

/* 1. sample schema */
const sample = JSON.parse(fs.readFileSync(path.join(root, "sample-report.json"), "utf8"));
const schemaErrs = validateReport(sample);
check("sample-report.json conforms to schema", schemaErrs.length === 0, schemaErrs.join("; "));
const sampleSmart = sample.storage.physical.map((d) => d.smart || {});
check("sample report carries SMART wear, spare and total written fields",
  sampleSmart.every((sm) => "wearPercent" in sm && "sparePercent" in sm && "totalWrittenBytes" in sm) &&
  sampleSmart[0].wearPercent === 12 && sampleSmart[0].sparePercent === 98 &&
  typeof sampleSmart[0].totalWrittenBytes === "number" &&
  sampleSmart[1].wearPercent === null && sampleSmart[1].sparePercent === null);
check("sample report carries SMART unavailable reasons for null fields",
  sampleSmart[1].unavailableReasons &&
  sampleSmart[1].unavailableReasons.wearPercent === "not-reported" &&
  sampleSmart[1].unavailableReasons.sparePercent === "platform-not-exposed");
check("sample-report.json is marked as sample data", sample.sampleData === true);

/* 2. embedded sample in index.html */
const html = fs.readFileSync(path.join(root, "index.html"), "utf8").replace(/\r\n/g, "\n");
const m = html.match(/const SAMPLE_REPORT = (\{.*?\});\n/s);
check("index.html embeds SAMPLE_REPORT", !!m);
if (m) {
  const embedded = JSON.parse(m[1]);
  const canonical = (v) => Array.isArray(v) ? v.map(canonical)
    : (v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
  check("embedded sample matches sample-report.json",
    JSON.stringify(canonical(embedded)) === JSON.stringify(canonical(sample)));
}

/* 3. no external resources in index.html */
const externalRefs = html.match(/<(?:script|link|img|iframe)[^>]+(?:src|href)\s*=\s*"https?:[^"]*"/gi) || [];
check("index.html has no external resource references", externalRefs.length === 0, externalRefs.join(", "));
check("index.html has no fetch/XHR network calls", !/fetch\(|XMLHttpRequest|WebSocket/.test(html));

/* 4. collect.ps1 */
const ps1Path = path.join(root, "collect.ps1");
const ps1Buf = fs.readFileSync(ps1Path);
check("collect.ps1 starts with UTF-16LE BOM", ps1Buf[0] === 0xff && ps1Buf[1] === 0xfe);
const ps1 = ps1Buf.toString("utf16le");
const schemaKeys = ["computerName", "manufacturer", "model", "osName", "osVersion", "osBuild",
  "uptimeSeconds", "cores", "logicalProcessors", "maxClockMHz", "totalBytes", "modules",
  "capacityBytes", "speedMHz", "partNumber", "vramBytes", "driverVersion", "biosVersion",
  "biosDate", "physical", "logical", "drive", "fileSystem", "freeBytes",
  "smart", "temperatureC", "powerOnHours", "powerOnCount", "wearPercent", "sparePercent",
  "totalWrittenBytes", "unavailableReasons", "ipv4", "ipv6",
  "macAddress", "linkSpeedMbps", "width", "height", "refreshRateHz", "chargePercent",
  "designCapacityMWh", "fullChargeCapacityMWh", "peripherals", "moni-report", "collectedAt"];
const missingKeys = schemaKeys.filter((k) => !ps1.includes(k));
check("collect.ps1 emits all schema keys", missingKeys.length === 0, "missing: " + missingKeys.join(", "));
const forbidden = ["Invoke-WebRequest", "Invoke-RestMethod", "Start-BitsTransfer", "Send-MailMessage",
  "Net.WebClient", "WebRequest", "HttpClient", "curl.exe", "ftp.exe", "Test-Connection", "Send-"];
const foundForbidden = forbidden.filter((f) => ps1.includes(f));
check("collect.ps1 contains no network-sending commands", foundForbidden.length === 0, "found: " + foundForbidden.join(", "));
check("collect.ps1 writes moni-report.json", ps1.includes("moni-report.json"));
check("collect.ps1 writes through a same-directory temporary file before replacement",
  ps1.includes("WriteAllText($TempPath") && ps1.includes("[System.IO.File]::Replace") &&
  ps1.includes("[System.IO.File]::Move"));
check("collect.ps1 preserves a 0% battery charge as a real value",
  /chargePercent\s*=\s*Num0-OrNull\s+\$wb\.EstimatedChargeRemaining/.test(ps1));
check("collect.ps1 preserves zero and negative SMART temperatures as real values",
  /\$smartTemp\s*=\s*NumSigned-OrNull \(Prop-OrNull \$rc 'Temperature'\)/.test(ps1));
const opens = (ps1.match(/\{/g) || []).length, closes = (ps1.match(/\}/g) || []).length;
check("collect.ps1 braces balance", opens === closes, opens + " vs " + closes);
const po = (ps1.match(/\(/g) || []).length, pc = (ps1.match(/\)/g) || []).length;
check("collect.ps1 parentheses balance", po === pc, po + " vs " + pc);

/* 5. collect.bat */
const batPath = path.join(root, "collect.bat");
const bat = fs.readFileSync(batPath);
const batText = bat.toString("latin1");
check("collect.bat is ASCII-only", bat.every((b) => b < 128));
check("collect.bat calls collect.ps1", batText.includes("collect.ps1"));
check("collect.bat has a pause", /pause/.test(batText));
if (process.platform === "win32") {
  validateLiveCollector(batPath, (script, cwd) => {
    fs.copyFileSync(ps1Path, path.join(path.dirname(script), "collect.ps1"));
    // cmd strips the outer quotes with /s; NUL lets the launcher finish its pause.
    const command = '""' + path.relative(cwd, script) + '" < NUL"';
    execFileSync("cmd.exe", ["/d", "/s", "/c", command], {
      ...collectorOptions, cwd, windowsVerbatimArguments: true
    });
  }, "collect.ps1");
}

/* 6. README */
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
check("README documents the BIOSMAN split", readme.includes("BIOSMAN"));
check("README states what Moni does NOT do", /やらないこと|does NOT|does not do/i.test(readme));
check("README documents the Linux collector", readme.includes("collect.sh"));

/* 7. collect.sh (Linux collector) */
const shPath = path.join(root, "collect.sh");
check("collect.sh exists", fs.existsSync(shPath));
if (fs.existsSync(shPath)) {
  const sh = fs.readFileSync(shPath, "utf8");
  check("collect.sh has a bash shebang", sh.startsWith("#!/usr/bin/env bash") || sh.startsWith("#!/bin/bash"));
  const missingShKeys = schemaKeys.filter((k) => !sh.includes(k));
  check("collect.sh emits all schema keys", missingShKeys.length === 0, "missing: " + missingShKeys.join(", "));
  const forbiddenNet = ["curl", "wget", "/dev/tcp", "netcat", "socat", "telnet", "Invoke-WebRequest"];
  const foundNet = forbiddenNet.filter((f) => sh.includes(f));
  check("collect.sh contains no network-sending commands", foundNet.length === 0, "found: " + foundNet.join(", "));
  const forbiddenWrite = ["mkfs", "fdisk", "parted", "systemctl", "shutdown", "reboot", "apt-get", "dnf install", "pacman -", "dd if=", "umount"];
  const foundWrite = forbiddenWrite.filter((f) => sh.includes(f));
  check("collect.sh contains no system-changing commands", foundWrite.length === 0, "found: " + foundWrite.join(", "));
  check("collect.sh writes moni-report.json", sh.includes("moni-report.json"));
  check("collect.sh writes through a same-directory temporary file before rename",
    sh.includes('mktemp "$SCRIPT_DIR/.moni-report.json.tmp.XXXXXX"') &&
    sh.includes('mv -f "$TMP_PATH" "$OUT_PATH"'));
  check("collect.sh preserves zero-second uptime as a real value",
    sh.includes('jnum_nonneg "$sys_uptime"'));
  validateBashScript(shPath);

  if (process.platform === "linux") validateLiveCollector(shPath, runBashCollector);

  if (process.platform === "linux") {
    // SMART parsing fixture: stub smartctl and lsblk so collect.sh runs
    // against a fixed ATA attribute table whose VALUE column is
    // zero-padded to 3 digits ("098"), exactly as real smartctl prints
    // it. Guards the wear/spare parsing against octal misreads and
    // invalid JSON numbers, which string-level checks cannot see.
    const fxName = "collect.sh parses zero-padded ATA SMART values as decimal (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-smart-fixture-"));
      const binDir = path.join(fx, "bin");
      fs.mkdirSync(binDir);
      const fixture = [
        "smartctl 7.4 (fixture)",
        "SMART overall-health self-assessment test result: PASSED",
        "ID# ATTRIBUTE_NAME          FLAG     VALUE WORST THRESH TYPE      UPDATED  WHEN_FAILED RAW_VALUE",
        "  9 Power_On_Hours          0x0032   098   098   000    Old_age   Always       -       0003210 (130 84 0)",
        " 12 Power_Cycle_Count       0x0032   100   100   000    Old_age   Always       -       812",
        "194 Temperature_Celsius     0x0022   065   055   000    Old_age   Always       -       42",
        "232 Available_Reservd_Space 0x0033   098   098   010    Pre-fail  Always       -       0",
        "233 Media_Wearout_Indicator 0x0032   090   090   000    Old_age   Always       -       0",
        "241 Total_LBAs_Written      0x0032   100   100   000    Old_age   Always       -       12345678",
        ""
      ].join("\n");
      fs.writeFileSync(path.join(binDir, "smartctl"),
        "#!/bin/sh\ncat <<'MONI_EOF'\n" + fixture + "MONI_EOF\n", { mode: 0o755 });
      fs.writeFileSync(path.join(binDir, "lsblk"),
        "#!/bin/sh\ncase \" $* \" in *LABEL*) exit 0 ;;\nesac\n" +
        "echo 'NAME=\"sda\" MODEL=\"Fixture SSD\" SIZE=\"500107862016\" TRAN=\"sata\" ROTA=\"0\" TYPE=\"disk\"'\n",
        { mode: 0o755 });
      const scriptDir = path.join(fx, "Moni (fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      execFileSync(bash, [script], { stdio: "ignore", timeout: 60000,
        env: { ...process.env, PATH: binDir + ":" + process.env.PATH } });
      const live = JSON.parse(fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8").replace(/^\uFEFF/, ""));
      const smarts = (live.storage.physical || []).map((d) => d.smart).filter(Boolean);
      const hit = smarts.find((sm) => sm.wearPercent === 10 && sm.sparePercent === 98 &&
        sm.totalWrittenBytes === 6320987136 && sm.powerOnHours === 3210 && sm.temperatureC === 42);
      check(fxName, !!hit, "smarts: " + JSON.stringify(smarts.slice(0, 2)));
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(fxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }

    const nvmeFxName = "collect.sh parses NVMe wear, spare and total written values (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-smart-nvme-fixture-"));
      const binDir = path.join(fx, "bin");
      fs.mkdirSync(binDir);
      const fixture = [
        "smartctl 7.4 (fixture)",
        "SMART overall-health self-assessment test result: PASSED",
        "SMART/Health Information (NVMe Log 0x02)",
        "Critical Warning:                   0x00",
        "Temperature:                        -5 Celsius",
        "Available Spare:                    98%",
        "Available Spare Threshold:          10%",
        "Percentage Used:                    12%",
        "Data Units Read:                    20,000,000 [10.2 TB]",
        "Data Units Written:                 45,898,437 [23.5 TB]",
        "Host Read Commands:                 1000000",
        "Host Write Commands:                2000000",
        "Controller Busy Time:               123",
        "Power Cycles:                       812",
        "Power On Hours:                     3,210",
        ""
      ].join("\n");
      fs.writeFileSync(path.join(binDir, "smartctl"),
        "#!/bin/sh\ncat <<'MONI_EOF'\n" + fixture + "MONI_EOF\n", { mode: 0o755 });
      fs.writeFileSync(path.join(binDir, "lsblk"),
        "#!/bin/sh\ncase \" $* \" in *LABEL*) exit 0 ;;\nesac\n" +
        "echo 'NAME=\"nvme0n1\" MODEL=\"Fixture NVMe\" SIZE=\"500107862016\" TRAN=\"nvme\" ROTA=\"0\" TYPE=\"disk\"'\n",
        { mode: 0o755 });
      const scriptDir = path.join(fx, "Moni (nvme fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      execFileSync(bash, [script], { stdio: "ignore", timeout: 60000,
        env: { ...process.env, PATH: binDir + ":" + process.env.PATH } });
      const live = JSON.parse(fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8").replace(/^\uFEFF/, ""));
      const smarts = (live.storage.physical || []).map((d) => d.smart).filter(Boolean);
      const hit = smarts.find((sm) => sm.status === "ok" &&
        sm.powerOnHours === 3210 && sm.powerOnCount === 812 && sm.temperatureC === -5 && sm.wearPercent === 12 &&
        sm.sparePercent === 98 && sm.totalWrittenBytes === 45898437 * 512000 &&
        sm.unavailableReasons === null);
      check(nvmeFxName, !!hit, "smarts: " + JSON.stringify(smarts.slice(0, 2)));
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(nvmeFxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }

    const failedFxName = "collect.sh reports why SMART values are unavailable when smartctl cannot read (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-smart-failed-fixture-"));
      const binDir = path.join(fx, "bin");
      fs.mkdirSync(binDir);
      fs.writeFileSync(path.join(binDir, "smartctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      fs.writeFileSync(path.join(binDir, "lsblk"),
        "#!/bin/sh\ncase \" $* \" in *LABEL*) exit 0 ;;\nesac\n" +
        "echo 'NAME=\"sda\" MODEL=\"Fixture SSD\" SIZE=\"500107862016\" TRAN=\"sata\" ROTA=\"0\" TYPE=\"disk\"'\n",
        { mode: 0o755 });
      const scriptDir = path.join(fx, "Moni (failed fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      execFileSync(bash, [script], { stdio: "ignore", timeout: 60000,
        env: { ...process.env, PATH: binDir + ":" + process.env.PATH } });
      const live = JSON.parse(fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8").replace(/^\uFEFF/, ""));
      const smarts = (live.storage.physical || []).map((d) => d.smart).filter(Boolean);
      const hit = smarts.find((sm) => sm.status === null && sm.temperatureC === null &&
        sm.powerOnHours === null && sm.powerOnCount === null && sm.wearPercent === null &&
        sm.sparePercent === null && sm.totalWrittenBytes === null && sm.unavailableReasons &&
        ["status", "temperatureC", "powerOnHours", "powerOnCount", "wearPercent", "sparePercent", "totalWrittenBytes"]
          .every((key) => sm.unavailableReasons[key] === "smartctl-read-failed"));
      check(failedFxName, !!hit, "smarts: " + JSON.stringify(smarts.slice(0, 2)));
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(failedFxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }

    const refreshFxName = "collect.sh preserves fractional display refresh rates (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-refresh-fixture-"));
      const binDir = path.join(fx, "bin");
      fs.mkdirSync(binDir);
      fs.writeFileSync(path.join(binDir, "xrandr"), "#!/bin/sh\ncat <<'MONI_EOF'\n" +
        "eDP-1 connected primary 1920x1080+0+0 300mm x 170mm\n" +
        "   1920x1080    143.97*+  60.00\n" +
        "MONI_EOF\n", { mode: 0o755 });
      const scriptDir = path.join(fx, "Moni (refresh fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      execFileSync(bash, [script], { stdio: "ignore", timeout: 60000,
        env: { ...process.env, PATH: binDir + ":" + process.env.PATH, DISPLAY: ":99" } });
      const live = JSON.parse(fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8").replace(/^\uFEFF/, ""));
      const hit = (live.displays || []).find((d) => d.name === "eDP-1" && d.width === 1920 &&
        d.height === 1080 && d.refreshRateHz === 143.97);
      check(refreshFxName, !!hit, "displays: " + JSON.stringify(live.displays));
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(refreshFxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }

    const interlacedFxName = "collect.sh preserves interlaced display modes as numeric resolution (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-interlaced-fixture-"));
      const binDir = path.join(fx, "bin");
      fs.mkdirSync(binDir);
      fs.writeFileSync(path.join(binDir, "xrandr"), "#!/bin/sh\ncat <<'MONI_EOF'\n" +
        "eDP-1 connected primary 1920x1080+0+0 300mm x 170mm\n" +
        "   1920x1080i   60.00*+  50.00\n" +
        "MONI_EOF\n", { mode: 0o755 });
      const scriptDir = path.join(fx, "Moni (interlaced fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      execFileSync(bash, [script], { stdio: "ignore", timeout: 60000,
        env: { ...process.env, PATH: binDir + ":" + process.env.PATH, DISPLAY: ":99" } });
      const live = JSON.parse(fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8").replace(/^\uFEFF/, ""));
      const hit = (live.displays || []).find((d) => d.name === "eDP-1" && d.width === 1920 &&
        d.height === 1080 && d.refreshRateHz === 60);
      check(interlacedFxName, !!hit, "displays: " + JSON.stringify(live.displays));
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(interlacedFxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }

    const zramFxName = "collect.sh does not report RAM-backed zram as a physical disk (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-zram-fixture-"));
      const binDir = path.join(fx, "bin");
      fs.mkdirSync(binDir);
      fs.writeFileSync(path.join(binDir, "smartctl"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
      fs.writeFileSync(path.join(binDir, "lsblk"),
        "#!/bin/sh\ncase \" $* \" in *LABEL*) exit 0 ;;\nesac\n" +
        "echo 'NAME=\"zram0\" MODEL=\"\" SIZE=\"2147483648\" TRAN=\"\" ROTA=\"0\" TYPE=\"disk\"'\n" +
        "echo 'NAME=\"sda\" MODEL=\"Fixture SSD\" SIZE=\"500107862016\" TRAN=\"sata\" ROTA=\"0\" TYPE=\"disk\"'\n",
        { mode: 0o755 });
      const scriptDir = path.join(fx, "Moni (zram fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      execFileSync(bash, [script], { stdio: "ignore", timeout: 60000,
        env: { ...process.env, PATH: binDir + ":" + process.env.PATH } });
      const live = JSON.parse(fs.readFileSync(path.join(scriptDir, "moni-report.json"), "utf8").replace(/^\uFEFF/, ""));
      const names = (live.storage.physical || []).map((d) => d.model);
      check(zramFxName, names.length === 1 && names[0] === "Fixture SSD",
        "physical: " + JSON.stringify(live.storage.physical));
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(zramFxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }

    const atomicFxName = "collect.sh keeps the previous report when output writing is truncated (fixture)";
    try {
      const fx = fs.mkdtempSync(path.join(os.tmpdir(), "moni-atomic-fixture-"));
      const scriptDir = path.join(fx, "Moni (atomic fixture)");
      fs.mkdirSync(scriptDir);
      const script = path.join(scriptDir, "collect.sh");
      fs.copyFileSync(shPath, script);
      const reportPath = path.join(scriptDir, "moni-report.json");
      const previous = '{"format":"moni-report","version":1,"preexisting":true}\n';
      fs.writeFileSync(reportPath, previous);
      const result = spawnSync(bash,
        ["-c", "ulimit -f 1; bash \"$1\"", "moni-atomic-fixture", script],
        { encoding: "utf8", timeout: 60000 });
      const after = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, "utf8") : null;
      const tempsLeft = fs.readdirSync(scriptDir).filter((name) => name.startsWith(".moni-report.json.tmp."));
      const reportsFailure = result.stderr.includes("レポートを書き込めませんでした");
      check(atomicFxName,
        result.status === 1 && result.signal === null && after === previous &&
        tempsLeft.length === 0 && reportsFailure,
        "status: " + result.status + ", signal: " + result.signal +
        ", preserved: " + (after === previous) + ", temp files: " + tempsLeft.length +
        ", error message: " + reportsFailure);
      fs.rmSync(fx, { recursive: true, force: true });
    } catch (e) {
      check(atomicFxName, false, String(e.code ?? e.signal ?? e.status ?? e.name));
    }
  }
}

/* 8. viewer features: I18N symmetry, diff comparison, masked share export */
const jaStart = html.indexOf("\n  ja: {");
const enStart = html.indexOf("\n  en: {");
const i18nEnd = enStart >= 0 ? html.indexOf("\n};", enStart) : -1;
function i18nKeys(slice) {
  const out = new Set();
  const re = /^\s{4}([A-Za-z][A-Za-z0-9]*):/gm;
  let mm;
  while ((mm = re.exec(slice))) out.add(mm[1]);
  return out;
}
if (jaStart >= 0 && enStart > jaStart && i18nEnd > enStart) {
  const jaKeys = i18nKeys(html.slice(jaStart, enStart));
  const enKeys = i18nKeys(html.slice(enStart, i18nEnd));
  const onlyJa = [...jaKeys].filter((k) => !enKeys.has(k));
  const onlyEn = [...enKeys].filter((k) => !jaKeys.has(k));
  check("I18N ja/en key sets are symmetric", onlyJa.length === 0 && onlyEn.length === 0,
    "ja-only: " + onlyJa.join(", ") + " / en-only: " + onlyEn.join(", "));
  check("I18N defines errRead in both ja and en", jaKeys.has("errRead") && enKeys.has("errRead"));
} else {
  check("I18N ja/en key sets are symmetric", false, "I18N blocks not found");
}
check("index.html implements report diff (flattenReport/diffReports/diffArea)",
  html.includes("function flattenReport") && html.includes("function diffReports") &&
  html.includes('id="diffArea"') && html.includes('id="btnCompare"'));
check("index.html implements masked share export (maskReport/shareModal)",
  html.includes("function maskReport") && html.includes('id="shareModal"') &&
  html.includes('id="btnShareExport"') && html.includes("(masked)"));
const maskStart = html.indexOf("function maskReport");
const maskBody = maskStart >= 0 ? html.slice(maskStart, html.indexOf("\n}", maskStart)) : "";
check("maskReport masks computerName, macAddress, ipv4 and ipv6 by field",
  ["computerName", "macAddress", "ipv4", "ipv6"].every((k) => maskBody.includes(k)),
  "maskReport body missing a field");

check("index.html implements BIOSMAN paste-import export",
  html.includes("function buildBiosmanExport") && html.includes('id="btnExportBiosman"') &&
  html.includes("biosman-import.txt") && html.includes('data-i18n="btnExportBiosman"'));
const biosmanFnStart = html.indexOf("function buildBiosmanExport");
const biosmanFnEnd = biosmanFnStart >= 0 ? html.indexOf("\nfunction download", biosmanFnStart) : -1;
const biosmanFnSrc = biosmanFnStart >= 0 && biosmanFnEnd > biosmanFnStart ? html.slice(biosmanFnStart, biosmanFnEnd) : "";
let biosmanApi = null, biosmanApiError = "";
if (biosmanFnSrc) {
  try {
    biosmanApi = new Function(`
      "use strict";
      const state = { report: null };
      const isNil = (v) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
      ${biosmanFnSrc}
      return { buildBiosmanExport };
    `)();
  } catch (e) {
    biosmanApiError = String(e && e.message || e);
  }
}
check("BIOSMAN export function evaluates in isolation", !!biosmanApi, biosmanApiError);
if (biosmanApi) {
  const expectedBiosman = "BASEBOARD_MANUFACTURER=Sample Board Works\n" +
    "BASEBOARD_PRODUCT=SBW Z790 SAMPLE\n" +
    "BIOS_VERSION=1.20\n" +
    "BIOS_RELEASEDATE=2025-09-12\n";
  check("BIOSMAN export writes the four expected KEY=VALUE lines",
    biosmanApi.buildBiosmanExport(sample) === expectedBiosman,
    JSON.stringify(biosmanApi.buildBiosmanExport(sample)));

  const sparse = JSON.parse(JSON.stringify(sample));
  sparse.motherboard = { manufacturer: null, product: undefined, biosVersion: null, biosDate: null };
  const expectedSparse = "BASEBOARD_MANUFACTURER=\nBASEBOARD_PRODUCT=\nBIOS_VERSION=\nBIOS_RELEASEDATE=\n";
  check("BIOSMAN export keeps missing values empty without guessing",
    biosmanApi.buildBiosmanExport(sparse) === expectedSparse,
    JSON.stringify(biosmanApi.buildBiosmanExport(sparse)));

  const multiline = JSON.parse(JSON.stringify(sample));
  multiline.motherboard.product = "Board line 1\r\nBoard line 2";
  const multilineOut = biosmanApi.buildBiosmanExport(multiline);
  check("BIOSMAN export flattens value line breaks so every key stays on one line",
    multilineOut.trimEnd().split("\n").length === 4 &&
    multilineOut.includes("BASEBOARD_PRODUCT=Board line 1 Board line 2\n"),
    JSON.stringify(multilineOut));

  const padded = JSON.parse(JSON.stringify(sample));
  padded.motherboard.manufacturer = "  Sample Board Works  ";
  const paddedOut = biosmanApi.buildBiosmanExport(padded);
  check("BIOSMAN export preserves leading and trailing whitespace in collected values",
    paddedOut.includes("BASEBOARD_MANUFACTURER=  Sample Board Works  \n"),
    JSON.stringify(paddedOut));
}


/* 8a. language preference persistence: save failures must be visible */
const showErrorStart = html.indexOf("function showError");
const showErrorEnd = showErrorStart >= 0 ? html.indexOf("\nfunction fileTooLarge", showErrorStart) : -1;
const showErrorSrc = showErrorStart >= 0 && showErrorEnd > showErrorStart ? html.slice(showErrorStart, showErrorEnd) : "";
const langPathStart = html.indexOf("/* ---------- language ---------- */");
const langPathEnd = langPathStart >= 0 ? html.indexOf("/* ---------- wiring ---------- */", langPathStart) : -1;
const langPathSrc = langPathStart >= 0 && langPathEnd > langPathStart ? html.slice(langPathStart, langPathEnd) : "";
check("index.html implements a surfaced language-save failure path",
  langPathSrc.includes("function saveLangPreference") &&
  langPathSrc.includes("saveLangPreference(state.lang)") &&
  langPathSrc.includes('showError(t("errLangSave"))'));
let langApi = null, langApiError = "";
if (showErrorSrc && langPathSrc) {
  try {
    langApi = new Function(`
      "use strict";
      const I18N = {
        ja: { errLangSave: "JA_LANG_SAVE_ERROR" },
        en: { errLangSave: "EN_LANG_SAVE_ERROR" }
      };
      const state = { lang: "ja", report: null };
      const elements = {
        errBanner: { textContent: "", style: { display: "none" } },
        searchInput: { placeholder: "" },
        langSel: { value: "" }
      };
      const document = {
        documentElement: { lang: "" },
        querySelectorAll: () => []
      };
      const $ = (id) => elements[id];
      const t = (key) => (I18N[state.lang] && I18N[state.lang][key]) || I18N.en[key] || key;
      const storageData = new Map();
      let storageFails = false;
      const localStorage = {
        setItem: (key, value) => {
          if (storageFails) throw new Error("injected storage failure");
          storageData.set(key, String(value));
        },
        getItem: (key) => storageData.has(key) ? storageData.get(key) : null
      };
      function renderReport() {}
      ${showErrorSrc}
      ${langPathSrc}
      return {
        setLang, state, elements, document, storageData,
        setStorageFailure: (value) => { storageFails = !!value; }
      };
    `)();
  } catch (e) {
    langApiError = String(e && e.message || e);
  }
}
check("viewer language-save path evaluates in isolation", !!langApi, langApiError);
if (langApi) {
  langApi.setLang("en");
  check("language preference saves normally without an error (positive control)",
    langApi.storageData.get("moni-lang") === "en" &&
    langApi.document.documentElement.lang === "en" &&
    langApi.elements.langSel.value === "en" &&
    langApi.elements.errBanner.textContent === "" &&
    langApi.elements.errBanner.style.display === "none");

  langApi.setLang("ja");
  langApi.setStorageFailure(true);
  let langSaveThrew = false;
  try { langApi.setLang("en"); } catch (e) { langSaveThrew = true; }
  check("language save failure is surfaced while the session language still changes",
    langSaveThrew === false &&
    langApi.storageData.get("moni-lang") === "ja" &&
    langApi.document.documentElement.lang === "en" &&
    langApi.elements.langSel.value === "en" &&
    langApi.elements.errBanner.textContent === "EN_LANG_SAVE_ERROR" &&
    langApi.elements.errBanner.style.display === "block");

  langApi.setStorageFailure(false);
  langApi.setLang("ja");
  check("successful language save clears a previous language-save error",
    langApi.storageData.get("moni-lang") === "ja" &&
    langApi.document.documentElement.lang === "ja" &&
    langApi.elements.errBanner.textContent === "" &&
    langApi.elements.errBanner.style.display === "none");
}

check("format rejection message does not claim that display is attempted",
  !html.includes('表示は試みます') && !html.includes('Trying to display it anyway'));

/* 8b. viewer load hardening: reject non-reports and sanitize malformed entries */
const loadPathStart = html.indexOf("function isObjectEntry");
const loadPathEnd = loadPathStart >= 0 ? html.indexOf("\nfunction loadSample", loadPathStart) : -1;
const loadPathSrc = loadPathStart >= 0 && loadPathEnd > loadPathStart ? html.slice(loadPathStart, loadPathEnd) : "";
check("index.html implements sanitizeReport and parseAndLoad guards",
  loadPathSrc.includes("function sanitizeReport") && loadPathSrc.includes("Array.isArray(obj)") &&
  loadPathSrc.includes('obj.format !== "moni-report"') && loadPathSrc.includes("sanitizeReport(obj)"));
let loadApi = null, loadApiError = "";
if (loadPathSrc) {
  try {
    loadApi = new Function(`
      "use strict";
      const state = { report: null, compare: null };
      const banner = { textContent: "", style: {} };
      const $ = () => banner;
      const t = (key) => key;
      let renders = 0;
      function renderReport() { renders++; }
      ${loadPathSrc}
      return { parseAndLoad, sanitizeReport, state, banner, renderCount: () => renders, fileTooLarge, MAX_INPUT_TEXT_LENGTH, MAX_INPUT_FILE_SIZE };
    `)();
  } catch (e) {
    loadApiError = String(e && e.message || e);
  }
}
check("viewer load-path functions evaluate in isolation", !!loadApi, loadApiError);
if (loadApi) {
  const validLoaded = loadApi.parseAndLoad(JSON.stringify(sample));
  check("parseAndLoad accepts a valid sample report without changing its contents",
    validLoaded === true && JSON.stringify(loadApi.state.report) === JSON.stringify(sample) && loadApi.state.report !== sample);

  const acceptedReport = loadApi.state.report;
  const wrongFormat = JSON.parse(JSON.stringify(sample));
  wrongFormat.format = "not-moni-report";
  const wrongFormatResult = loadApi.parseAndLoad(JSON.stringify(wrongFormat));
  check("parseAndLoad rejects format mismatch without changing state",
    wrongFormatResult === false && loadApi.state.report === acceptedReport && loadApi.banner.textContent === "errFormat");

  const version999 = JSON.parse(JSON.stringify(sample));
  version999.version = 999;
  const version999Result = loadApi.parseAndLoad(JSON.stringify(version999));
  check("parseAndLoad rejects version 999 without changing state",
    version999Result === false && loadApi.state.report === acceptedReport && loadApi.banner.textContent === "errVersion");

  const missingVersion = JSON.parse(JSON.stringify(sample));
  delete missingVersion.version;
  const missingVersionResult = loadApi.parseAndLoad(JSON.stringify(missingVersion));
  check("parseAndLoad rejects a missing version without changing state",
    missingVersionResult === false && loadApi.state.report === acceptedReport && loadApi.banner.textContent === "errVersion");

  const stringVersion = JSON.parse(JSON.stringify(sample));
  stringVersion.version = "1";
  const stringVersionResult = loadApi.parseAndLoad(JSON.stringify(stringVersion));
  check("parseAndLoad rejects a string version without changing state",
    stringVersionResult === false && loadApi.state.report === acceptedReport && loadApi.banner.textContent === "errVersion");

  const oversizedInputReport = JSON.parse(JSON.stringify(sample));
  oversizedInputReport.extraOversizedField = "x".repeat(1048576);
  const oversizedInput = JSON.stringify(oversizedInputReport);
  const oversizedInputResult = loadApi.parseAndLoad(oversizedInput);
  check("parseAndLoad rejects input text over the size cap before parsing without changing state",
    oversizedInput.length > 1048576 && oversizedInputResult === false &&
    loadApi.state.report === acceptedReport && loadApi.banner.textContent === "errTooLarge");

  loadApi.banner.textContent = "";
  check("file size precheck bound is 3x the text cap (max bytes per code unit)",
    loadApi.MAX_INPUT_TEXT_LENGTH === 1048576 && loadApi.MAX_INPUT_FILE_SIZE === loadApi.MAX_INPUT_TEXT_LENGTH * 3);
  check("fileTooLarge accepts a file at the byte bound without an error",
    loadApi.fileTooLarge({ size: loadApi.MAX_INPUT_FILE_SIZE }) === false && loadApi.banner.textContent === "");
  check("fileTooLarge rejects a file over the byte bound before reading with errTooLarge",
    loadApi.fileTooLarge({ size: loadApi.MAX_INPUT_FILE_SIZE + 1 }) === true && loadApi.banner.textContent === "errTooLarge");
  loadApi.banner.textContent = "";
  check("fileTooLarge tolerates a missing file or size without an error",
    loadApi.fileTooLarge(null) === false && loadApi.fileTooLarge({}) === false && loadApi.banner.textContent === "");

  const wiringStarts = [
    ["fileInput", html.indexOf('$("fileInput").addEventListener')],
    ["compareFileInput", html.indexOf('$("compareFileInput").addEventListener')],
    ["drop", html.indexOf('addEventListener("drop"')],
  ];
  for (const [handlerName, handlerStart] of wiringStarts) {
    const block = handlerStart >= 0 ? html.slice(handlerStart, handlerStart + 2000) : "";
    check(handlerName + " handler checks the file size before readAsText",
      block.includes("fileTooLarge") && block.includes("readAsText") &&
      block.indexOf("fileTooLarge") < block.indexOf("readAsText"));
    check(handlerName + " read path reports a FileReader failure with errRead",
      block.includes("onerror") && block.includes("errRead") &&
      block.indexOf("onerror") < block.indexOf("readAsText"));
  }

  const arrayResult = loadApi.parseAndLoad(JSON.stringify([sample]));
  check("parseAndLoad rejects an array top level without changing state",
    arrayResult === false && loadApi.state.report === acceptedReport && loadApi.banner.textContent === "errParse");

  const nonBooleanSampleValues = ["false", "true", 1, 0, null, {}, []];
  check("parseAndLoad treats non-boolean sampleData values as not sample data",
    nonBooleanSampleValues.every((value) => {
      const typed = JSON.parse(JSON.stringify(sample));
      typed.sampleData = value;
      return loadApi.parseAndLoad(JSON.stringify(typed)) === true &&
        loadApi.state.report.sampleData === false &&
        typeof loadApi.state.report.sampleData === "boolean";
    }));

  check("parseAndLoad preserves boolean sampleData values",
    [true, false].every((value) => {
      const typed = JSON.parse(JSON.stringify(sample));
      typed.sampleData = value;
      return loadApi.parseAndLoad(JSON.stringify(typed)) === true &&
        loadApi.state.report.sampleData === value &&
        typeof loadApi.state.report.sampleData === "boolean";
    }));

  /* A "__proto__" key in the file must stay an ordinary data property:
     if capStringLengths rebuilt the object with a plain assignment, the
     key would vanish and the rebuilt object would inherit the file's
     "__proto__" value, so fields the report does not contain would read
     as attacker-chosen values. The over-long string forces the rebuild. */
  const protoTop = JSON.parse(JSON.stringify(sample));
  delete protoTop.sampleData; delete protoTop.collectedAt; delete protoTop.collector;
  protoTop.system.computerName = "x" + "y".repeat(600);
  const protoTopText = "{" + '"__proto__":{"sampleData":true,"collectedAt":"FAKE-DATE","collector":"FAKE-COLLECTOR"},' +
    JSON.stringify(protoTop).slice(1);
  const protoTopResult = loadApi.parseAndLoad(protoTopText);
  const protoTopReport = loadApi.state.report;
  check("parseAndLoad keeps a top-level __proto__ key from becoming the report's prototype",
    protoTopResult === true &&
    Object.prototype.hasOwnProperty.call(protoTopReport, "__proto__") &&
    protoTopReport.sampleData === false && protoTopReport.collectedAt === undefined &&
    protoTopReport.collector === undefined && ({}).sampleData === undefined);
  check("the preserved __proto__ key round-trips as data in the JSON export",
    JSON.stringify(protoTopReport).includes('"FAKE-DATE"'));

  const protoNested = JSON.parse(JSON.stringify(sample));
  delete protoNested.system.osName;
  protoNested.system.manufacturer = "z".repeat(600);
  const protoNestedText = JSON.stringify(protoNested).replace('"system":{', '"system":{"__proto__":{"osName":"FAKE-OS"},');
  const protoNestedResult = loadApi.parseAndLoad(protoNestedText);
  const protoNestedSystem = loadApi.state.report && loadApi.state.report.system;
  check("parseAndLoad keeps a nested __proto__ key from supplying a missing section field",
    protoNestedResult === true && !!protoNestedSystem &&
    Object.prototype.hasOwnProperty.call(protoNestedSystem, "__proto__") &&
    protoNestedSystem.osName === undefined && ({}).osName === undefined);

  const corrupt = JSON.parse(JSON.stringify(sample));
  corrupt.memory.modules = [null, "bad", 42, [], ...corrupt.memory.modules];
  corrupt.gpus = [null, "bad", 42, [], ...corrupt.gpus];
  corrupt.network = [null, "bad", 42, [], ...corrupt.network];
  corrupt.displays = [null, "bad", 42, [], ...corrupt.displays];
  corrupt.peripherals = [null, "bad", 42, [], ...corrupt.peripherals];
  corrupt.storage.physical = [null, "bad", 42, [], ...corrupt.storage.physical];
  corrupt.storage.logical = [null, "bad", 42, [], ...corrupt.storage.logical];
  const cleanedCorrupt = loadApi.sanitizeReport(corrupt);
  check("sanitizeReport drops non-object array entries only",
    JSON.stringify(cleanedCorrupt.memory.modules) === JSON.stringify(sample.memory.modules) &&
    JSON.stringify(cleanedCorrupt.gpus) === JSON.stringify(sample.gpus) &&
    JSON.stringify(cleanedCorrupt.network) === JSON.stringify(sample.network) &&
    JSON.stringify(cleanedCorrupt.displays) === JSON.stringify(sample.displays) &&
    JSON.stringify(cleanedCorrupt.peripherals) === JSON.stringify(sample.peripherals) &&
    JSON.stringify(cleanedCorrupt.storage.physical) === JSON.stringify(sample.storage.physical) &&
    JSON.stringify(cleanedCorrupt.storage.logical) === JSON.stringify(sample.storage.logical));

  const corruptLoaded = loadApi.parseAndLoad(JSON.stringify(corrupt));
  check("parseAndLoad stores a sanitized report for malformed array entries",
    corruptLoaded === true && JSON.stringify(loadApi.state.report.memory.modules) === JSON.stringify(sample.memory.modules) &&
    JSON.stringify(loadApi.state.report.storage.physical) === JSON.stringify(sample.storage.physical));

  const malformedSections = JSON.parse(JSON.stringify(sample));
  malformedSections.system = "broken";
  malformedSections.cpu = 42;
  malformedSections.memory = "broken";
  malformedSections.motherboard = ["broken"];
  malformedSections.storage = "broken";
  malformedSections.battery = "broken";
  malformedSections.gpus = "broken";
  malformedSections.network = 42;
  malformedSections.displays = null;
  malformedSections.peripherals = { broken: true };
  const cleanedSections = loadApi.sanitizeReport(malformedSections);
  check("sanitizeReport normalizes malformed sections and array fields",
    JSON.stringify(cleanedSections.system) === "{}" &&
    JSON.stringify(cleanedSections.cpu) === "{}" &&
    JSON.stringify(cleanedSections.motherboard) === "{}" &&
    Array.isArray(cleanedSections.memory.modules) && cleanedSections.memory.modules.length === 0 &&
    Array.isArray(cleanedSections.storage.physical) && cleanedSections.storage.physical.length === 0 &&
    Array.isArray(cleanedSections.storage.logical) && cleanedSections.storage.logical.length === 0 &&
    ["gpus", "network", "displays", "peripherals"].every((k) => Array.isArray(cleanedSections[k]) && cleanedSections[k].length === 0) &&
    cleanedSections.battery === null);

  const badIp = JSON.parse(JSON.stringify(sample));
  badIp.network = [{ name: "eth", ipv4: "192.0.2.1", ipv6: 42 }, ...badIp.network];
  const cleanedIp = loadApi.sanitizeReport(badIp);
  check("sanitizeReport normalizes non-array ipv4/ipv6 to empty arrays",
    Array.isArray(cleanedIp.network[0].ipv4) && cleanedIp.network[0].ipv4.length === 0 &&
    Array.isArray(cleanedIp.network[0].ipv6) && cleanedIp.network[0].ipv6.length === 0 &&
    JSON.stringify(cleanedIp.network.slice(1)) === JSON.stringify(sample.network));

  const mixedIp = JSON.parse(JSON.stringify(sample));
  mixedIp.network[0].ipv4 = ["192.0.2.1", 123, null, {}, ["10.0.0.1"], "192.0.2.2"];
  mixedIp.network[0].ipv6 = [42, "fe80::1", null, { addr: "fe80::2" }];
  const cleanedMixedIp = loadApi.sanitizeReport(mixedIp);
  check("sanitizeReport drops non-string ipv4/ipv6 entries and keeps string entries",
    JSON.stringify(cleanedMixedIp.network[0].ipv4) === JSON.stringify(["192.0.2.1", "192.0.2.2"]) &&
    JSON.stringify(cleanedMixedIp.network[0].ipv6) === JSON.stringify(["fe80::1"]) &&
    JSON.stringify(cleanedMixedIp.network.slice(1)) === JSON.stringify(sample.network.slice(1)));

  const makeObjects = (count, prefix) => Array.from({ length: count }, (_, i) => ({ name: prefix + "-" + i }));
  const oversized = JSON.parse(JSON.stringify(sample));
  oversized.memory.modules = makeObjects(5000, "memory-module");
  oversized.storage.physical = makeObjects(5000, "storage-physical");
  oversized.storage.logical = makeObjects(5000, "storage-logical");
  oversized.gpus = makeObjects(5000, "gpu");
  oversized.displays = makeObjects(5000, "display");
  oversized.peripherals = makeObjects(5000, "peripheral");
  oversized.network = makeObjects(2000, "network");
  oversized.network[0].ipv4 = Array.from({ length: 5000 }, (_, i) => "192.0.2." + (i % 256));
  oversized.network[0].ipv6 = Array.from({ length: 5000 }, (_, i) => "2001:db8::" + i.toString(16));
  const cleanedOversized = loadApi.sanitizeReport(oversized);
  check("sanitizeReport caps array counts and keeps leading entries",
    cleanedOversized.memory.modules.length === 128 && cleanedOversized.memory.modules[0].name === "memory-module-0" &&
    cleanedOversized.storage.physical.length === 256 && cleanedOversized.storage.physical[0].name === "storage-physical-0" &&
    cleanedOversized.storage.logical.length === 256 && cleanedOversized.storage.logical[0].name === "storage-logical-0" &&
    cleanedOversized.gpus.length === 64 && cleanedOversized.gpus[0].name === "gpu-0" &&
    cleanedOversized.displays.length === 64 && cleanedOversized.displays[0].name === "display-0" &&
    cleanedOversized.peripherals.length === 512 && cleanedOversized.peripherals[0].name === "peripheral-0" &&
    cleanedOversized.network.length === 128 && cleanedOversized.network[0].name === "network-0" &&
    cleanedOversized.network[0].ipv4.length === 64 && cleanedOversized.network[0].ipv4[0] === "192.0.2.0" &&
    cleanedOversized.network[0].ipv6.length === 64 && cleanedOversized.network[0].ipv6[0] === "2001:db8::0");

  const oversizedLoaded = loadApi.parseAndLoad(JSON.stringify(oversized));
  check("parseAndLoad applies array count limits",
    oversizedLoaded === true &&
    loadApi.state.report.memory.modules.length === 128 && loadApi.state.report.memory.modules[0].name === "memory-module-0" &&
    loadApi.state.report.storage.physical.length === 256 && loadApi.state.report.storage.physical[0].name === "storage-physical-0" &&
    loadApi.state.report.storage.logical.length === 256 && loadApi.state.report.storage.logical[0].name === "storage-logical-0" &&
    loadApi.state.report.gpus.length === 64 && loadApi.state.report.gpus[0].name === "gpu-0" &&
    loadApi.state.report.displays.length === 64 && loadApi.state.report.displays[0].name === "display-0" &&
    loadApi.state.report.peripherals.length === 512 && loadApi.state.report.peripherals[0].name === "peripheral-0" &&
    loadApi.state.report.network.length === 128 && loadApi.state.report.network[0].name === "network-0" &&
    loadApi.state.report.network[0].ipv4.length === 64 && loadApi.state.report.network[0].ipv4[0] === "192.0.2.0" &&
    loadApi.state.report.network[0].ipv6.length === 64 && loadApi.state.report.network[0].ipv6[0] === "2001:db8::0");

  const longText = "0123456789abcdef".repeat(256);
  const longStrings = JSON.parse(JSON.stringify(sample));
  longStrings.system.computerName = longText;
  longStrings.peripherals.forEach((p) => {
    p.name = longText;
    p.description = longText;
  });
  longStrings.network[0].ipv4 = longStrings.network[0].ipv4.map(() => longText);
  const collectStrings = (v, out = []) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach((item) => collectStrings(item, out));
    else if (v !== null && typeof v === "object") Object.keys(v).forEach((k) => collectStrings(v[k], out));
    return out;
  };
  const collectKeys = (v, out = []) => {
    if (Array.isArray(v)) v.forEach((item) => collectKeys(item, out));
    else if (v !== null && typeof v === "object") {
      Object.keys(v).forEach((k) => {
        out.push(k);
        collectKeys(v[k], out);
      });
    }
    return out;
  };
  const cleanedLongStrings = loadApi.sanitizeReport(longStrings);
  check("sanitizeReport caps string lengths and keeps leading characters",
    collectStrings(cleanedLongStrings).every((v) => v.length <= 512) &&
    cleanedLongStrings.system.computerName === longText.slice(0, 512) &&
    cleanedLongStrings.peripherals.every((p) => p.name === longText.slice(0, 512) && p.description === longText.slice(0, 512)) &&
    cleanedLongStrings.network[0].ipv4.every((ip) => ip === longText.slice(0, 512)));

  const longStringsLoaded = loadApi.parseAndLoad(JSON.stringify(longStrings));
  check("parseAndLoad applies string length limits",
    longStringsLoaded === true &&
    loadApi.state.report.system.computerName === longText.slice(0, 512) &&
    loadApi.state.report.peripherals.every((p) => p.name === longText.slice(0, 512) && p.description === longText.slice(0, 512)) &&
    loadApi.state.report.network[0].ipv4.every((ip) => ip === longText.slice(0, 512)));

  const exactLengthKey = "e".repeat(512);
  const overlongKey = "k".repeat(600);
  const collisionPrefix = "c".repeat(512);
  const collisionFirstKey = collisionPrefix + "-first";
  const collisionSecondKey = collisionPrefix + "-second";
  const longKeys = JSON.parse(JSON.stringify(sample));
  longKeys.extraKeys = {
    [overlongKey]: "overlong-key-value",
    [exactLengthKey]: "exact-key-value",
    [collisionFirstKey]: "collision-first-value",
    [collisionSecondKey]: "collision-second-value"
  };
  const cleanedLongKeys = loadApi.sanitizeReport(longKeys);
  check("sanitizeReport caps object key lengths and preserves values",
    collectKeys(cleanedLongKeys).every((k) => k.length <= 512) &&
    cleanedLongKeys.extraKeys[overlongKey.slice(0, 512)] === "overlong-key-value" &&
    cleanedLongKeys.extraKeys[exactLengthKey] === "exact-key-value" &&
    Object.keys(cleanedLongKeys.extraKeys).filter((k) => k === collisionPrefix).length === 1 &&
    cleanedLongKeys.extraKeys[collisionPrefix] === "collision-second-value");

  const longKeysLoaded = loadApi.parseAndLoad(JSON.stringify(longKeys));
  check("parseAndLoad applies object key length limits",
    longKeysLoaded === true &&
    collectKeys(loadApi.state.report).every((k) => k.length <= 512) &&
    loadApi.state.report.extraKeys[overlongKey.slice(0, 512)] === "overlong-key-value" &&
    loadApi.state.report.extraKeys[exactLengthKey] === "exact-key-value" &&
    Object.keys(loadApi.state.report.extraKeys).filter((k) => k === collisionPrefix).length === 1 &&
    loadApi.state.report.extraKeys[collisionPrefix] === "collision-second-value");

  const boundaryValueBase = "a".repeat(511);
  const boundaryValue = boundaryValueBase + "\uD83D\uDE00" + "xxxx";
  const boundaryKeyBase = "k".repeat(511);
  const boundaryKey = boundaryKeyBase + "\uD83D\uDE00" + "xxxx";
  const leadingMiddleLones = "\uD800ab\uDC00cd";
  const validEmojiPair = "emoji-\uD83D\uDE00";
  const exact512Plain = "n".repeat(512);
  const surrogateReport = JSON.parse(JSON.stringify(sample));
  surrogateReport.system.computerName = boundaryValue;
  surrogateReport.system.osName = leadingMiddleLones;
  surrogateReport.system.manufacturer = validEmojiPair;
  surrogateReport.system.model = exact512Plain;
  surrogateReport.extraKeys = { [boundaryKey]: "boundary-key-value" };
  const surrogatesLoaded = loadApi.parseAndLoad(JSON.stringify(surrogateReport));
  const cleanedSurrogates = loadApi.state.report;
  const cleanedBoundaryValue = cleanedSurrogates.system.computerName;
  const boundaryValueLast = cleanedBoundaryValue.charCodeAt(cleanedBoundaryValue.length - 1);
  check("parseAndLoad makes a boundary-split string value well-formed",
    surrogatesLoaded === true &&
    cleanedBoundaryValue === boundaryValueBase &&
    cleanedBoundaryValue.length <= 512 &&
    cleanedBoundaryValue.isWellFormed() &&
    (boundaryValueLast < 0xD800 || boundaryValueLast > 0xDFFF));

  const boundaryKeys = Object.keys(cleanedSurrogates.extraKeys);
  const cleanedBoundaryKey = boundaryKeys[0] || "";
  const boundaryKeyLast = cleanedBoundaryKey.charCodeAt(cleanedBoundaryKey.length - 1);
  check("parseAndLoad makes a boundary-split object key well-formed",
    boundaryKeys.length === 1 &&
    cleanedBoundaryKey === boundaryKeyBase &&
    cleanedBoundaryKey.length <= 512 &&
    cleanedBoundaryKey.isWellFormed() &&
    (boundaryKeyLast < 0xD800 || boundaryKeyLast > 0xDFFF) &&
    cleanedSurrogates.extraKeys[cleanedBoundaryKey] === "boundary-key-value");

  check("parseAndLoad removes leading and middle lone surrogate units from strings",
    cleanedSurrogates.system.osName === "abcd" &&
    cleanedSurrogates.system.osName.isWellFormed());

  check("parseAndLoad preserves valid emoji pairs and exactly 512-unit ordinary strings",
    cleanedSurrogates.system.manufacturer === validEmojiPair &&
    cleanedSurrogates.system.manufacturer.isWellFormed() &&
    cleanedSurrogates.system.model === exact512Plain &&
    cleanedSurrogates.system.model.length === 512);

  const veryLongText = "x".repeat(100000);
  let deepNested = { payload: veryLongText };
  for (let i = 0; i < 12; i++) deepNested = { next: deepNested };
  const wideValue = "w".repeat(500);
  const wideObject = {};
  for (let i = 0; i < 600; i++) wideObject["key" + i] = wideValue;
  const extremeReport = JSON.parse(JSON.stringify(sample));
  extremeReport.extraDeep = deepNested;
  extremeReport.extraWide = wideObject;
  const collectObjectKeyCounts = (v, out = []) => {
    if (Array.isArray(v)) v.forEach((item) => collectObjectKeyCounts(item, out));
    else if (v !== null && typeof v === "object") {
      out.push(Object.keys(v).length);
      Object.keys(v).forEach((k) => collectObjectKeyCounts(v[k], out));
    }
    return out;
  };
  const cleanedExtreme = loadApi.sanitizeReport(extremeReport);
  const cleanedExtremeJson = JSON.stringify(cleanedExtreme);
  check("sanitizeReport prunes deep subtrees and caps object keys",
    collectStrings(cleanedExtreme).every((v) => v.length <= 512) &&
    collectObjectKeyCounts(cleanedExtreme).every((count) => count <= 256) &&
    cleanedExtreme.extraDeep.next.next.next.next.next.next.next === null &&
    Object.keys(cleanedExtreme.extraWide).length === 256 &&
    cleanedExtreme.extraWide.key0 === wideValue &&
    cleanedExtremeJson.length < 150000,
    "json length: " + cleanedExtremeJson.length);

  const extremeLoaded = loadApi.parseAndLoad(JSON.stringify(extremeReport));
  const loadedExtremeJson = JSON.stringify(loadApi.state.report);
  check("parseAndLoad prunes deep subtrees and caps object keys",
    extremeLoaded === true &&
    collectStrings(loadApi.state.report).every((v) => v.length <= 512) &&
    collectObjectKeyCounts(loadApi.state.report).every((count) => count <= 256) &&
    loadApi.state.report.extraDeep.next.next.next.next.next.next.next === null &&
    Object.keys(loadApi.state.report.extraWide).length === 256 &&
    loadApi.state.report.extraWide.key0 === wideValue &&
    loadedExtremeJson.length < 150000,
    "json length: " + loadedExtremeJson.length);

  const hugeArrayReport = JSON.parse(JSON.stringify(sample));
  hugeArrayReport.extraHuge = Array.from({ length: 1000 }, (_, i) => ({ name: "extra-" + i }));
  hugeArrayReport.extraHuge[0].values = Array.from({ length: 1000 }, (_, i) => "value-" + i);
  hugeArrayReport.system.nestedHuge = Array.from({ length: 1000 }, (_, i) => "nested-" + i);
  hugeArrayReport.extraWithinLimit = Array.from({ length: 16 }, (_, i) => ({ name: "within-" + i }));
  hugeArrayReport.system.nestedWithinLimit = Array.from({ length: 16 }, (_, i) => "nested-within-" + i);
  const cleanedHugeArrays = loadApi.sanitizeReport(hugeArrayReport);
  check("sanitizeReport caps unknown and nested array lengths",
    cleanedHugeArrays.extraHuge.length === 512 && cleanedHugeArrays.extraHuge[0].name === "extra-0" &&
    cleanedHugeArrays.extraHuge[0].values.length === 512 && cleanedHugeArrays.extraHuge[0].values[0] === "value-0" &&
    cleanedHugeArrays.system.nestedHuge.length === 512 && cleanedHugeArrays.system.nestedHuge[0] === "nested-0" &&
    JSON.stringify(cleanedHugeArrays.extraWithinLimit) === JSON.stringify(hugeArrayReport.extraWithinLimit) &&
    JSON.stringify(cleanedHugeArrays.system.nestedWithinLimit) === JSON.stringify(hugeArrayReport.system.nestedWithinLimit));

  const hugeArraysLoaded = loadApi.parseAndLoad(JSON.stringify(hugeArrayReport));
  check("parseAndLoad applies generic array length limits",
    hugeArraysLoaded === true &&
    loadApi.state.report.extraHuge.length === 512 && loadApi.state.report.extraHuge[0].name === "extra-0" &&
    loadApi.state.report.extraHuge[0].values.length === 512 && loadApi.state.report.extraHuge[0].values[0] === "value-0" &&
    loadApi.state.report.system.nestedHuge.length === 512 && loadApi.state.report.system.nestedHuge[0] === "nested-0" &&
    JSON.stringify(loadApi.state.report.extraWithinLimit) === JSON.stringify(hugeArrayReport.extraWithinLimit) &&
    JSON.stringify(loadApi.state.report.system.nestedWithinLimit) === JSON.stringify(hugeArrayReport.system.nestedWithinLimit));

  const nonfiniteText = JSON.stringify(sample).slice(0, -1) + ',"extension":{"overflow":1e999,"negOverflow":-1e999,"nested":{"values":[42,1e999]}}}';
  const nonfiniteLoaded = loadApi.parseAndLoad(nonfiniteText);
  check("parseAndLoad normalizes non-finite unknown numeric values to null",
    nonfiniteLoaded === true &&
    loadApi.state.report.extension.overflow === null &&
    loadApi.state.report.extension.negOverflow === null &&
    loadApi.state.report.extension.nested.values[0] === 42 &&
    loadApi.state.report.extension.nested.values[1] === null);
  const nanReport = JSON.parse(JSON.stringify(sample));
  nanReport.extension = { quietNaN: NaN, positive: Infinity, negative: -Infinity };
  const cleanedNonfiniteObject = loadApi.sanitizeReport(nanReport);
  check("sanitizeReport normalizes NaN and infinity object values to null",
    cleanedNonfiniteObject.extension.quietNaN === null &&
    cleanedNonfiniteObject.extension.positive === null &&
    cleanedNonfiniteObject.extension.negative === null);

  const nonfiniteBeforeExport = loadApi.state.report;
  const nonfiniteExported = JSON.stringify(nonfiniteBeforeExport, null, 2);
  const nonfiniteReloaded = loadApi.parseAndLoad(nonfiniteExported);
  check("JSON export and reload preserve a report sanitized for non-finite numbers",
    nonfiniteReloaded === true && JSON.stringify(loadApi.state.report) === JSON.stringify(nonfiniteBeforeExport));

  const badNumerics = JSON.parse(JSON.stringify(sample));
  badNumerics.system.uptimeSeconds = -1;
  badNumerics.cpu.cores = "20";
  badNumerics.memory.totalBytes = 1e308;
  badNumerics.memory.modules[0].speedMHz = "5600";
  badNumerics.gpus[0].vramBytes = -1024;
  badNumerics.storage.physical[0].smart.powerOnHours = "100";
  badNumerics.storage.physical[0].smart.wearPercent = "12";
  badNumerics.storage.physical[0].smart.totalWrittenBytes = -1;
  badNumerics.storage.logical[0].totalBytes = "1000";
  badNumerics.network[0].linkSpeedMbps = -1000;
  badNumerics.displays[0].width = "2560";
  badNumerics.battery = { chargePercent: 150, designCapacityMWh: 69800, fullChargeCapacityMWh: 66400, status: "Discharging" };
  const cleanedBadNumerics = loadApi.sanitizeReport(badNumerics);
  check("sanitizeReport nulls wrong-type negative and huge numeric fields",
    cleanedBadNumerics.system.uptimeSeconds === null &&
    cleanedBadNumerics.cpu.cores === null &&
    cleanedBadNumerics.memory.totalBytes === null &&
    cleanedBadNumerics.memory.modules[0].speedMHz === null &&
    cleanedBadNumerics.gpus[0].vramBytes === null &&
    cleanedBadNumerics.storage.physical[0].smart.powerOnHours === null &&
    cleanedBadNumerics.storage.physical[0].smart.wearPercent === null &&
    cleanedBadNumerics.storage.physical[0].smart.totalWrittenBytes === null &&
    cleanedBadNumerics.storage.logical[0].totalBytes === null &&
    cleanedBadNumerics.network[0].linkSpeedMbps === null &&
    cleanedBadNumerics.displays[0].width === null &&
    cleanedBadNumerics.battery.chargePercent === null &&
    cleanedBadNumerics.battery.designCapacityMWh === 69800 &&
    cleanedBadNumerics.battery.fullChargeCapacityMWh === 66400);

  const badNumericsLoaded = loadApi.parseAndLoad(JSON.stringify(badNumerics));
  check("parseAndLoad applies numeric field validation",
    badNumericsLoaded === true &&
    loadApi.state.report.system.uptimeSeconds === null &&
    loadApi.state.report.cpu.cores === null &&
    loadApi.state.report.memory.totalBytes === null &&
    loadApi.state.report.memory.modules[0].speedMHz === null &&
    loadApi.state.report.gpus[0].vramBytes === null &&
    loadApi.state.report.storage.physical[0].smart.powerOnHours === null &&
    loadApi.state.report.storage.physical[0].smart.wearPercent === null &&
    loadApi.state.report.storage.physical[0].smart.totalWrittenBytes === null &&
    loadApi.state.report.storage.logical[0].totalBytes === null &&
    loadApi.state.report.network[0].linkSpeedMbps === null &&
    loadApi.state.report.displays[0].width === null &&
    loadApi.state.report.battery.chargePercent === null &&
    loadApi.state.report.battery.designCapacityMWh === 69800 &&
    loadApi.state.report.battery.fullChargeCapacityMWh === 66400);

  const smartPercentRange = JSON.parse(JSON.stringify(sample));
  smartPercentRange.storage.physical[0].smart.wearPercent = 256;
  smartPercentRange.storage.physical[0].smart.sparePercent = 101;
  smartPercentRange.storage.physical[1].smart.wearPercent = 0;
  smartPercentRange.storage.physical[1].smart.sparePercent = 100;
  const validWearDisk = JSON.parse(JSON.stringify(smartPercentRange.storage.physical[0]));
  validWearDisk.smart.wearPercent = 255;
  validWearDisk.smart.sparePercent = 100;
  smartPercentRange.storage.physical.push(validWearDisk);
  const smartPercentRangeIsClean = (r) =>
    r.storage.physical[0].smart.wearPercent === null &&
    r.storage.physical[0].smart.sparePercent === null &&
    r.storage.physical[1].smart.wearPercent === 0 &&
    r.storage.physical[1].smart.sparePercent === 100 &&
    r.storage.physical[2].smart.wearPercent === 255 &&
    r.storage.physical[2].smart.sparePercent === 100;
  check("sanitizeReport bounds SMART wear and spare percentages while preserving valid endurance values",
    smartPercentRangeIsClean(loadApi.sanitizeReport(smartPercentRange)));
  check("parseAndLoad applies SMART percentage bounds",
    loadApi.parseAndLoad(JSON.stringify(smartPercentRange)) === true &&
    smartPercentRangeIsClean(loadApi.state.report));

  const badStrings = JSON.parse(JSON.stringify(sample));
  badStrings.collectedAt = { unexpected: "object" };
  badStrings.collector = ["not", "a", "string"];
  badStrings.system.computerName = { unexpected: "object" };
  badStrings.system.osName = false;
  badStrings.cpu.name = ["not", "a", "string"];
  badStrings.memory.modules[0].type = 42;
  badStrings.memory.modules[0].partNumber = { unexpected: "object" };
  badStrings.gpus[0].name = { unexpected: "object" };
  badStrings.gpus[0].driverVersion = false;
  badStrings.motherboard.biosVersion = 12345;
  badStrings.storage.physical[0].model = ["not", "a", "string"];
  badStrings.storage.physical[0].busType = 42;
  badStrings.storage.physical[0].smart.status = false;
  badStrings.storage.logical[0].drive = { unexpected: "object" };
  badStrings.storage.logical[0].fileSystem = 42;
  badStrings.network[0].name = ["not", "a", "string"];
  badStrings.network[0].status = false;
  badStrings.network[0].macAddress = { unexpected: "object" };
  badStrings.displays[0].name = 42;
  badStrings.battery = { chargePercent: 80, status: { unexpected: "object" }, designCapacityMWh: 50000, fullChargeCapacityMWh: 46000 };
  badStrings.peripherals[0].name = { unexpected: "object" };
  badStrings.peripherals[0].description = ["not", "a", "string"];
  const wrongTypeStringsNulled = (r) =>
    r.collectedAt === null && r.collector === null &&
    r.system.computerName === null && r.system.osName === null &&
    r.cpu.name === null &&
    r.memory.modules[0].type === null && r.memory.modules[0].partNumber === null &&
    r.gpus[0].name === null && r.gpus[0].driverVersion === null &&
    r.motherboard.biosVersion === null &&
    r.storage.physical[0].model === null && r.storage.physical[0].busType === null &&
    r.storage.physical[0].smart.status === null &&
    r.storage.logical[0].drive === null && r.storage.logical[0].fileSystem === null &&
    r.network[0].name === null && r.network[0].status === null && r.network[0].macAddress === null &&
    r.displays[0].name === null &&
    r.battery.status === null &&
    r.peripherals[0].name === null && r.peripherals[0].description === null;

  const cleanedBadStrings = loadApi.sanitizeReport(badStrings);
  check("sanitizeReport nulls wrong-type string fields instead of coercing them",
    wrongTypeStringsNulled(cleanedBadStrings));

  const badStringsLoaded = loadApi.parseAndLoad(JSON.stringify(badStrings));
  check("parseAndLoad applies string field validation",
    badStringsLoaded === true && wrongTypeStringsNulled(loadApi.state.report));

  const renderStart = html.indexOf("const isNil =");
  const renderEnd = renderStart >= 0 ? html.indexOf("\nfunction diffReports", renderStart) : -1;
  const renderSrc = renderStart >= 0 && renderEnd > renderStart ? html.slice(renderStart, renderEnd) : "";
  const diffFnStart = html.indexOf("function diffReports");
  const diffFnEnd = diffFnStart >= 0 ? html.indexOf("\nconst CAT_ORDER", diffFnStart) : -1;
  const diffFnSrc = diffFnStart >= 0 && diffFnEnd > diffFnStart ? html.slice(diffFnStart, diffFnEnd) : "";
  const maskFnStart = html.indexOf("function maskReport");
  const maskFnEnd = maskFnStart >= 0 ? html.indexOf("\nfunction renderReport", maskFnStart) : -1;
  const maskFnSrc = maskFnStart >= 0 && maskFnEnd > maskFnStart ? html.slice(maskFnStart, maskFnEnd) : "";
  let renderApi = null, renderApiError = "";
  try {
    renderApi = new Function(`
      "use strict";
      const t = (key) => key;
      ${renderSrc}
      ${diffFnSrc}
      ${maskFnSrc}
      return { buildSections, flattenReport, diffReports, maskReport };
    `)();
  } catch (e) {
    renderApiError = String(e && e.message || e);
  }
  check("viewer rendering functions evaluate in isolation", !!renderApi, renderApiError);
  if (renderApi) {
    let renderError = "";
    try {
      renderApi.buildSections(cleanedCorrupt);
      renderApi.flattenReport(cleanedCorrupt);
      renderApi.maskReport(cleanedCorrupt);
      renderApi.buildSections(cleanedIp);
      renderApi.flattenReport(cleanedIp);
    } catch (e) {
      renderError = String(e && e.message || e);
    }
    check("rendering paths do not throw for a sanitized corrupt report", renderError === "", renderError);

    const reportWithMemoryModule = (module) => {
      const r = JSON.parse(JSON.stringify(sample));
      r.memory.modules = [module];
      return r;
    };
    const collisionBefore = reportWithMemoryModule({
      partNumber: "x", capacityBytes: 1, type: "", manufacturer: "y|z", speedMHz: null
    });
    const collisionAfter = reportWithMemoryModule({
      partNumber: "x|1", capacityBytes: null, type: "y", manufacturer: "z", speedMHz: null
    });
    const collisionDiff = renderApi.diffReports(collisionBefore, collisionAfter);
    const collisionMemoryChanges = collisionDiff.changes.filter((c) => c.key.startsWith("memory.module|"));
    check("memory module diff identities do not collide across delimiter-bearing values",
      collisionMemoryChanges.length === 2 &&
      collisionMemoryChanges.some((c) => c.type === "removed" && c.before === "diffPresent") &&
      collisionMemoryChanges.some((c) => c.type === "added" && c.after === "diffPresent") &&
      collisionMemoryChanges.every((c) => c.type !== "changed"),
      JSON.stringify(collisionMemoryChanges.map((c) => c.type + ":" + c.key)));

    const sameModuleDiff = renderApi.diffReports(collisionBefore, collisionBefore);
    check("identical memory modules still compare as unchanged",
      sameModuleDiff.changes.length === 0 &&
      sameModuleDiff.unchanged.some((c) => c.key.startsWith("memory.module|") && c.value === "diffPresent"),
      "changes=" + sameModuleDiff.changes.length);

    const spacedModuleBefore = reportWithMemoryModule({
      partNumber: "PN 123", capacityBytes: 1, type: "DDR5", manufacturer: "Memory Maker", speedMHz: 4800
    });
    const spacedModuleAfter = JSON.parse(JSON.stringify(sample));
    spacedModuleAfter.memory.modules = [];
    const moduleRemovalDiff = renderApi.diffReports(spacedModuleBefore, spacedModuleAfter);
    const moduleRemovalChanges = moduleRemovalDiff.changes.filter((c) => c.key.startsWith("memory.module|"));
    check("removed memory modules collapse to one presence entry with encoded identities",
      moduleRemovalChanges.length === 1 &&
      moduleRemovalChanges[0].type === "removed" &&
      moduleRemovalChanges[0].before === "diffPresent",
      JSON.stringify(moduleRemovalChanges.map((c) => c.type + ":" + c.key)));

    const inconsistentNumbers = JSON.parse(JSON.stringify(sample));
    inconsistentNumbers.storage.logical[0].totalBytes = 1000;
    inconsistentNumbers.storage.logical[0].freeBytes = 2000;
    inconsistentNumbers.battery = {
      chargePercent: 80,
      status: "Discharging",
      designCapacityMWh: 5e-324,
      fullChargeCapacityMWh: 1e15
    };
    const cleanedInconsistent = loadApi.sanitizeReport(inconsistentNumbers);
    const inconsistentSections = renderApi.buildSections(cleanedInconsistent);
    const storageSection = inconsistentSections.find((section) => section.title === "catStorage");
    const logicalGroup = storageSection.groups.find((group) => group.subtitle === "fLogicalDrives");
    const logicalBars = logicalGroup.rows.map((r) => r.bar).filter((bar) => typeof bar === "number");
    const batterySection = inconsistentSections.find((section) => section.title === "catBattery");
    const healthRow = batterySection.groups[0].rows.find((r) => r.label === "fHealth");
    check("rendering suppresses impossible numeric ratios instead of showing invalid percentages",
      logicalBars.every((bar) => Number.isFinite(bar) && bar >= 0 && bar <= 100) &&
      healthRow.display === "na",
      "bars: " + JSON.stringify(logicalBars) + ", health: " + JSON.stringify(healthRow.display));

    const nullDrive = JSON.parse(JSON.stringify(sample));
    nullDrive.storage.logical[0].drive = null;
    const nullDriveSections = renderApi.buildSections(loadApi.sanitizeReport(nullDrive));
    const nullDriveGroup = nullDriveSections.find((section) => section.title === "catStorage")
      .groups.find((group) => group.subtitle === "fLogicalDrives");
    const okDriveSections = renderApi.buildSections(loadApi.sanitizeReport(JSON.parse(JSON.stringify(sample))));
    const okDriveGroup = okDriveSections.find((section) => section.title === "catStorage")
      .groups.find((group) => group.subtitle === "fLogicalDrives");
    check("rendering shows a null drive as unavailable instead of the literal text null",
      nullDriveGroup.rows[0].display === "na" && nullDriveGroup.rows[0].na === true &&
      okDriveGroup.rows[0].display === "C: (Windows)",
      "null drive: " + JSON.stringify(nullDriveGroup.rows[0].display) +
      ", normal drive: " + JSON.stringify(okDriveGroup.rows[0].display));

    const noPeripheralDescription = JSON.parse(JSON.stringify(sample));
    noPeripheralDescription.peripherals = [{ name: "Fixture USB Device", description: null }];
    const peripheralSections = renderApi.buildSections(loadApi.sanitizeReport(noPeripheralDescription));
    const peripheralRows = peripheralSections.find((section) => section.title === "catPeripherals").groups[0].rows;
    check("rendering shows a missing peripheral description as unavailable instead of blank",
      peripheralRows.length === 1 && peripheralRows[0].label === "Fixture USB Device" &&
      peripheralRows[0].display === "na" && peripheralRows[0].na === true,
      JSON.stringify(peripheralRows));

    const batteryBefore = JSON.parse(JSON.stringify(sample));
    batteryBefore.battery = { chargePercent: 80, status: "Discharging", designCapacityMWh: 50000, fullChargeCapacityMWh: 46000 };
    const batteryAfter = JSON.parse(JSON.stringify(sample));
    batteryAfter.battery = null;
    const batteryRemovalDiff = renderApi.diffReports(batteryBefore, batteryAfter);
    const batteryRemovalChanges = batteryRemovalDiff.changes.filter((c) => c.catKey === "catBattery");
    const batteryAdditionDiff = renderApi.diffReports(batteryAfter, batteryBefore);
    const batteryAdditionChanges = batteryAdditionDiff.changes.filter((c) => c.catKey === "catBattery");
    check("an added or removed battery collapses to one device entry in the diff",
      batteryRemovalChanges.length === 1 &&
      batteryRemovalChanges[0].type === "removed" &&
      batteryRemovalChanges[0].key === "battery.presence" &&
      batteryAdditionChanges.length === 1 &&
      batteryAdditionChanges[0].type === "added" &&
      batteryAdditionChanges[0].key === "battery.presence",
      JSON.stringify({
        removed: batteryRemovalChanges.map((c) => c.type + ":" + c.key),
        added: batteryAdditionChanges.map((c) => c.type + ":" + c.key)
      }));
    const noBatteryDiff = renderApi.diffReports(batteryAfter, batteryAfter);
    check("two battery-free reports keep battery absence in the unchanged entries",
      noBatteryDiff.changes.filter((c) => c.catKey === "catBattery").length === 0 &&
      noBatteryDiff.unchanged.some((c) => c.key === "battery.presence"),
      JSON.stringify({ changes: noBatteryDiff.changes.filter((c) => c.catKey === "catBattery"), unchanged: noBatteryDiff.unchanged.filter((c) => c.key === "battery.presence") }));

    const memoryBefore = JSON.parse(JSON.stringify(sample));
    const memoryAfter = JSON.parse(JSON.stringify(sample));
    memoryAfter.memory.totalBytes += 1;
    const memoryPrecisionDiff = renderApi.diffReports(memoryBefore, memoryAfter);
    check("byte-sized memory changes are compared exactly even when the display rounding is unchanged",
      memoryPrecisionDiff.changes.some((c) => c.type === "changed" && c.key === "memory.totalBytes") &&
      !memoryPrecisionDiff.unchanged.some((c) => c.key === "memory.totalBytes"),
      JSON.stringify(memoryPrecisionDiff.changes.filter((c) => c.key === "memory.totalBytes")));

    const emptyIpSections = renderApi.buildSections(loadApi.sanitizeReport(JSON.parse(JSON.stringify(sample))));
    const emptyIpNetworkGroup = emptyIpSections.find((section) => section.title === "catNetwork")
      .groups.find((group) => group.subtitle === "Wi-Fi");
    const emptyIpv4Row = emptyIpNetworkGroup.rows.find((r) => r.label === "fIpv4");
    const emptyIpv6Row = emptyIpNetworkGroup.rows.find((r) => r.label === "fIpv6");
    const emptyIpFlat = renderApi.flattenReport(loadApi.sanitizeReport(JSON.parse(JSON.stringify(sample))));
    const emptyIpv4DiffItem = emptyIpFlat.find((item) => item.key === "network|Wi-Fi#0.ipv4");
    const emptyIpv6DiffItem = emptyIpFlat.find((item) => item.key === "network|Wi-Fi#0.ipv6");
    check("rendering and diff show an interface with no collected IP addresses as none, not unavailable",
      emptyIpv4Row.display === "none" && emptyIpv4Row.na === false &&
      emptyIpv6Row.display === "none" && emptyIpv6Row.na === false &&
      emptyIpv4DiffItem.value === "none" && emptyIpv4DiffItem.compareValue === "none" &&
      emptyIpv6DiffItem.value === "none" && emptyIpv6DiffItem.compareValue === "none",
      "ipv4: " + JSON.stringify(emptyIpv4Row) + ", ipv6: " + JSON.stringify(emptyIpv6Row) +
      ", diff: " + JSON.stringify([emptyIpv4DiffItem, emptyIpv6DiffItem]));

    const smartSections = renderApi.buildSections(loadApi.sanitizeReport(JSON.parse(JSON.stringify(sample))));
    const physicalGroup = smartSections.find((section) => section.title === "catStorage")
      .groups.find((group) => group.subtitle === "fPhysicalDisks");
    const wearRows = physicalGroup.rows.filter((r) => r.label === "fSmartWear");
    const spareRows = physicalGroup.rows.filter((r) => r.label === "fSmartSpare");
    check("rendering shows localized SMART unavailable reasons without hiding the unavailable state",
      wearRows.length === 2 && spareRows.length === 2 &&
      wearRows[0].display === "12 %" && wearRows[0].na === false &&
      wearRows[1].display === "na (smartReasonNotReported)" && wearRows[1].na === true &&
      spareRows[1].display === "na (smartReasonPlatformNotExposed)" && spareRows[1].na === true,
      "wear: " + JSON.stringify(wearRows.map((r) => r.display)) +
      ", spare: " + JSON.stringify(spareRows.map((r) => r.display)));
  }
}

/* 9. collect-mac.sh (macOS collector) */
const macPath = path.join(root, "collect-mac.sh");
check("collect-mac.sh exists", fs.existsSync(macPath));
if (fs.existsSync(macPath)) {
  const mac = fs.readFileSync(macPath, "utf8");
  check("collect-mac.sh has a bash shebang", mac.startsWith("#!/usr/bin/env bash") || mac.startsWith("#!/bin/bash"));
  const missingMacKeys = schemaKeys.filter((k) => !mac.includes(k));
  check("collect-mac.sh emits all schema keys", missingMacKeys.length === 0, "missing: " + missingMacKeys.join(", "));
  const forbiddenMacNet = ["curl", "wget", "/dev/tcp", "netcat", "socat", "telnet", "Invoke-WebRequest"];
  const foundMacNet = forbiddenMacNet.filter((f) => mac.includes(f));
  check("collect-mac.sh contains no network-sending commands", foundMacNet.length === 0, "found: " + foundMacNet.join(", "));
  const forbiddenMacWrite = ["mkfs", "fdisk", "parted", "systemctl", "shutdown", "reboot", "apt-get", "dnf install", "pacman -", "dd if=", "umount", "diskutil erase", "diskutil partition", "nvram", "csrutil", "spctl", "softwareupdate"];
  const foundMacWrite = forbiddenMacWrite.filter((f) => mac.includes(f));
  check("collect-mac.sh contains no system-changing commands", foundMacWrite.length === 0, "found: " + foundMacWrite.join(", "));
  check("collect-mac.sh writes moni-report.json", mac.includes("moni-report.json"));
  check("collect-mac.sh writes through a same-directory temporary file before rename",
    mac.includes('mktemp "$SCRIPT_DIR/.moni-report.json.tmp.XXXXXX"') &&
    mac.includes('mv -f "$TMP_PATH" "$OUT_PATH"'));
  check("collect-mac.sh preserves zero-second uptime as a real value",
    mac.includes('jnum_nonneg "$sys_uptime"') &&
    mac.includes('"$now_sec" -ge "$boot_sec"'));
  check("collect-mac.sh preserves fractional display refresh rates",
    mac.includes('jnum_pos_decimal "$d_ref"') &&
    !mac.includes("ref = int(s)"));
  validateBashScript(macPath);

  const macSamplePath = path.join(root, "tests", "sample-report-mac.json");
  check("tests/sample-report-mac.json exists", fs.existsSync(macSamplePath));
  if (fs.existsSync(macSamplePath)) {
    const macSample = JSON.parse(fs.readFileSync(macSamplePath, "utf8"));
    const macErrs = validateReport(macSample);
    check("sample-report-mac.json conforms to schema", macErrs.length === 0, macErrs.join("; "));
    const macSmart = (macSample.storage.physical || []).map((d) => d.smart || {});
    check("sample-report-mac.json carries SMART counters and platform unavailable reasons",
      macSmart.length > 0 && macSmart.every((sm) =>
        "wearPercent" in sm && "sparePercent" in sm && "totalWrittenBytes" in sm &&
        sm.unavailableReasons && sm.unavailableReasons.wearPercent === "platform-not-exposed" &&
        sm.unavailableReasons.sparePercent === "platform-not-exposed" &&
        sm.unavailableReasons.totalWrittenBytes === "platform-not-exposed"));
    check("sample-report-mac.json is marked as sample data", macSample.sampleData === true);
    check("sample-report-mac.json comes from collect-mac.sh",
      typeof macSample.collector === "string" && macSample.collector.includes("collect-mac.sh"));
  }

  if (process.platform === "darwin") validateLiveCollector(macPath, runBashCollector);
}
check("README documents the macOS collector", readme.includes("collect-mac.sh"));

/* 10. desktop shell: the command-line report path refuses oversized
   files by size before reading them (the fourth load path; the three
   browser paths are covered by the fileTooLarge checks in section 8b) */
const mainJs = fs.readFileSync(path.join(root, "app", "main.js"), "utf8");
const guardStart = mainJs.indexOf("const MAX_REPORT_FILE_BYTES");
const guardFnStart = guardStart >= 0 ? mainJs.indexOf("function reportFileTooLarge", guardStart) : -1;
const guardEnd = guardFnStart >= 0 ? mainJs.indexOf("\n}", guardFnStart) : -1;
const guardSrc = guardStart >= 0 && guardEnd > guardFnStart ? mainJs.slice(guardStart, guardEnd + 2) : "";
let guardApi = null, guardApiError = "";
if (guardSrc) {
  try {
    guardApi = new Function(`
      "use strict";
      ${guardSrc}
      return { MAX_REPORT_FILE_BYTES, reportFileTooLarge };
    `)();
  } catch (e) {
    guardApiError = String(e && e.message || e);
  }
}
check("desktop shell size guard evaluates in isolation", !!guardApi, guardApiError);
if (guardApi) {
  check("desktop shell byte bound matches the viewer file bound (3x the text cap)",
    guardApi.MAX_REPORT_FILE_BYTES === 3145728 &&
    (!loadApi || guardApi.MAX_REPORT_FILE_BYTES === loadApi.MAX_INPUT_FILE_SIZE));
  check("reportFileTooLarge refuses only sizes over the bound",
    guardApi.reportFileTooLarge(guardApi.MAX_REPORT_FILE_BYTES) === false &&
    guardApi.reportFileTooLarge(guardApi.MAX_REPORT_FILE_BYTES + 1) === true &&
    guardApi.reportFileTooLarge(0) === false &&
    guardApi.reportFileTooLarge(undefined) === false &&
    guardApi.reportFileTooLarge("3145729") === false);
}
const decodeStart = mainJs.indexOf("function decodeReportFileText");
const decodeEnd = decodeStart >= 0 ? mainJs.indexOf("\n}", decodeStart) : -1;
const decodeSrc = decodeStart >= 0 && decodeEnd > decodeStart ? mainJs.slice(decodeStart, decodeEnd + 2) : "";
let decodeApi = null, decodeApiError = "";
if (decodeSrc) {
  try {
    decodeApi = new Function(`
      "use strict";
      ${decodeSrc}
      return { decodeReportFileText };
    `)();
  } catch (e) {
    decodeApiError = String(e && e.message || e);
  }
}
check("desktop shell report text decoder evaluates in isolation", !!decodeApi, decodeApiError);
if (decodeApi) {
  const jsonText = '{"format":"moni-report","version":1}';
  const utf8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(jsonText, "utf8")]);
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(jsonText, "utf16le")]);
  const beBody = Buffer.alloc(jsonText.length * 2);
  for (let i = 0; i < jsonText.length; i++) {
    beBody[i * 2] = 0;
    beBody[i * 2 + 1] = jsonText.charCodeAt(i);
  }
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]);
  check("desktop shell decodes UTF-8, UTF-16LE and UTF-16BE reports like the browser paths",
    decodeApi.decodeReportFileText(utf8) === jsonText &&
    decodeApi.decodeReportFileText(le) === jsonText &&
    decodeApi.decodeReportFileText(be) === jsonText,
    JSON.stringify([decodeApi.decodeReportFileText(utf8), decodeApi.decodeReportFileText(le), decodeApi.decodeReportFileText(be)]));
}
check("desktop shell routes command-line report bytes through the text decoder",
  mainJs.includes("text = decodeReportFileText(fs.readFileSync(reportPath));"));
const loadHandlerStart = mainJs.indexOf("did-finish-load");
const loadHandler = loadHandlerStart >= 0 ? mainJs.slice(loadHandlerStart) : "";
check("desktop shell checks the report file size before readFileSync",
  loadHandler.includes("fs.statSync") && loadHandler.includes("reportFileTooLarge") &&
  loadHandler.includes("fs.readFileSync") &&
  loadHandler.indexOf("reportFileTooLarge") < loadHandler.indexOf("fs.readFileSync"));

console.log(failures === 0 ? "\nALL CHECKS PASSED" : "\n" + failures + " CHECK(S) FAILED");
process.exit(failures === 0 ? 0 : 1);
