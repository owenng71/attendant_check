import axios, { AxiosInstance } from "axios";
import { wrapper } from "axios-cookiejar-support";
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { CookieJar } from "tough-cookie";
import { loadMoodleSession, loadMoodleSessions, moodleSessionTtlMs, saveMoodleSession } from "@/lib/moodleSessionCache";
import { MoodleCredential } from "@/lib/vault";

export type AttendanceCheckResult = {
  ok: boolean;
  status:
    | "accepted"
    | "already_recorded"
    | "processed_unverified"
    | "opened_no_form"
    | "login_failed"
    | "expired_or_denied"
    | "form_submit_failed"
    | "unknown";
  message: string;
  finalUrl?: string;
  pageTitle?: string;
  pageTextSample?: string;
};

export type MoodlePoolAccountInput = {
  sandboxId: string;
  displayName: string;
  usernameHint: string;
  credential?: MoodleCredential;
  error?: string;
};

export type MoodlePoolAccountStatus = {
  sandboxId: string;
  displayName: string;
  usernameHint: string;
  state: "memory" | "stored" | "cold" | "invalid";
  hot: boolean;
  ageMs?: number;
  expiresInMs?: number;
  lastLoginAt?: number;
  message?: string;
};

type SessionRecord = {
  jar: CookieJar;
  client: AxiosInstance;
  credentialKey: string;
  lastLoginAt: number;
};

declare global {
  var __vguMoodleSessions: Map<string, SessionRecord> | undefined;
  var __vguMoodleLoginPromises: Map<string, Promise<SessionRecord>> | undefined;
}

const DEFAULT_HTTP_TIMEOUT_MS = 8000;

function createClient(jar: CookieJar): AxiosInstance {
  return wrapper(
    axios.create({
      jar,
      withCredentials: true,
      maxRedirects: 5,
      timeout: moodleHttpTimeoutMs(),
      // Moodle can render useful attendance state inside 4xx error pages,
      // for example "Your attendance has already been set." on an expired QR.
      validateStatus: (status) => status >= 200 && status < 500,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      }
    })
  );
}

function credentialKey(credential: MoodleCredential) {
  return `${credential.moodleBaseUrl}|${credential.username}`;
}

function moodleHttpTimeoutMs() {
  const raw = Number(process.env.MOODLE_HTTP_TIMEOUT_MS || DEFAULT_HTTP_TIMEOUT_MS);
  if (!Number.isFinite(raw)) return DEFAULT_HTTP_TIMEOUT_MS;
  return Math.max(2000, Math.min(20000, Math.floor(raw)));
}

function getSessionCache() {
  global.__vguMoodleSessions ??= new Map<string, SessionRecord>();
  return global.__vguMoodleSessions;
}

function getLoginPromiseCache() {
  global.__vguMoodleLoginPromises ??= new Map<string, Promise<SessionRecord>>();
  return global.__vguMoodleLoginPromises;
}

export async function preloadMoodleSessions(credentials: MoodleCredential[]) {
  const sessions = getSessionCache();
  const maxAgeMs = moodleSessionTtlMs();
  const keys = [...new Set(credentials.map(credentialKey))].filter((key) => {
    const existing = sessions.get(key);
    return !existing || Date.now() - existing.lastLoginAt >= maxAgeMs;
  });

  if (keys.length === 0) return { loadedCount: 0 };

  const persisted = await loadMoodleSessions(keys);
  let loadedCount = 0;
  for (const [key, cached] of persisted) {
    if (Date.now() - cached.lastLoginAt >= maxAgeMs) continue;

    const jar = CookieJar.fromJSON(cached.jar);
    sessions.set(key, {
      jar,
      client: createClient(jar),
      credentialKey: key,
      lastLoginAt: cached.lastLoginAt
    });
    loadedCount += 1;
  }

  return { loadedCount };
}

export async function getMoodleSessionPoolStatus(accounts: MoodlePoolAccountInput[]) {
  const now = Date.now();
  const maxAgeMs = moodleSessionTtlMs();
  const sessions = getSessionCache();
  const credentials = accounts.flatMap((account) => account.credential ? [account.credential] : []);
  const keys = [...new Set(credentials.map(credentialKey))];
  const storedSessions = await loadMoodleSessions(keys).catch(() => new Map());

  let memoryCount = 0;
  let storedCount = 0;
  let coldCount = 0;
  let invalidCount = 0;

  const results: MoodlePoolAccountStatus[] = accounts.map((account) => {
    if (!account.credential) {
      invalidCount += 1;
      return {
        sandboxId: account.sandboxId,
        displayName: account.displayName,
        usernameHint: account.usernameHint,
        state: "invalid",
        hot: false,
        message: account.error || "Credential could not be loaded."
      };
    }

    const key = credentialKey(account.credential);
    const memory = sessions.get(key);
    if (memory && now - memory.lastLoginAt < maxAgeMs) {
      const ageMs = now - memory.lastLoginAt;
      memoryCount += 1;
      return {
        sandboxId: account.sandboxId,
        displayName: account.displayName,
        usernameHint: account.usernameHint,
        state: "memory",
        hot: true,
        ageMs,
        expiresInMs: Math.max(0, maxAgeMs - ageMs),
        lastLoginAt: memory.lastLoginAt
      };
    }

    const stored = storedSessions.get(key);
    if (stored && now - stored.lastLoginAt < maxAgeMs) {
      const ageMs = now - stored.lastLoginAt;
      storedCount += 1;
      return {
        sandboxId: account.sandboxId,
        displayName: account.displayName,
        usernameHint: account.usernameHint,
        state: "stored",
        hot: true,
        ageMs,
        expiresInMs: Math.max(0, maxAgeMs - ageMs),
        lastLoginAt: stored.lastLoginAt
      };
    }

    coldCount += 1;
    return {
      sandboxId: account.sandboxId,
      displayName: account.displayName,
      usernameHint: account.usernameHint,
      state: "cold",
      hot: false,
      message: "No reusable Moodle session is ready yet."
    };
  });

  return {
    totalCount: results.length,
    hotCount: memoryCount + storedCount,
    memoryCount,
    storedCount,
    coldCount,
    invalidCount,
    ttlMs: maxAgeMs,
    accounts: results
  };
}

export async function getLoggedInMoodleClient(credential: MoodleCredential, force = false): Promise<SessionRecord> {
  const key = credentialKey(credential);
  const sessions = getSessionCache();
  const loginPromises = getLoginPromiseCache();
  const existing = sessions.get(key);
  const maxAgeMs = moodleSessionTtlMs();

  if (!force && existing?.credentialKey === key && Date.now() - existing.lastLoginAt < maxAgeMs) {
    return existing;
  }

  const pending = loginPromises.get(key);
  if (!force && pending) return pending;

  if (!force) {
    const persisted = await loadMoodleSession(key).catch(() => null);
    if (persisted && Date.now() - persisted.lastLoginAt < maxAgeMs) {
      const jar = CookieJar.fromJSON(persisted.jar);
      const session: SessionRecord = {
        jar,
        client: createClient(jar),
        credentialKey: key,
        lastLoginAt: persisted.lastLoginAt
      };
      sessions.set(key, session);
      return session;
    }
  }

  const loginPromise = (async () => {
    const jar = new CookieJar();
    const client = createClient(jar);
    await loginMoodle(client, credential);

    const session: SessionRecord = { jar, client, credentialKey: key, lastLoginAt: Date.now() };
    sessions.set(key, session);
    const serialized = jar.toJSON();
    if (serialized) {
      await saveMoodleSession(key, serialized, session.lastLoginAt).catch(() => undefined);
    }
    return session;
  })();

  loginPromises.set(key, loginPromise);
  try {
    return await loginPromise;
  } finally {
    if (loginPromises.get(key) === loginPromise) {
      loginPromises.delete(key);
    }
  }
}

export async function warmupMoodleSession(credential: MoodleCredential) {
  await getLoggedInMoodleClient(credential);
  return { ok: true, warmedAt: new Date().toISOString() };
}

async function loginMoodle(client: AxiosInstance, credential: MoodleCredential) {
  const base = trimTrailingSlash(credential.moodleBaseUrl);
  const loginUrl = `${base}/login/index.php`;

  const loginPage = await client.get(loginUrl);
  const $ = cheerio.load(String(loginPage.data));
  const token = $('input[name="logintoken"]').attr("value") || "";

  const form = new URLSearchParams();
  form.set("username", credential.username);
  form.set("password", credential.password);
  form.set("anchor", "");
  if (token) form.set("logintoken", token);

  const response = await client.post(loginUrl, form.toString(), {
    headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: loginUrl }
  });

  const html = String(response.data || "");
  if (looksLikeLoginPage(html) && containsLoginError(html)) {
    throw new Error("App login failed. Check username/password in /add.");
  }

  if (looksLikeLoginPage(html)) {
    const home = await client.get(base + "/");
    const homeHtml = String(home.data || "");
    if (looksLikeLoginPage(homeHtml)) {
      throw new Error("App login did not complete. Check username/password in /add.");
    }
  }

  // Some Moodle themes still show login links when logged in, so avoid over-strict checks.
}

export async function checkAttendanceWithQrUrl(credential: MoodleCredential, qrUrl: string): Promise<AttendanceCheckResult> {
  const session = await getLoggedInMoodleClient(credential);

  try {
    const initial = await session.client.get(qrUrl, {
      headers: { Referer: credential.moodleBaseUrl }
    });

    const initialHtml = String(initial.data || "");
    if (looksLikeLoginPage(initialHtml)) {
      // Session probably expired or did not stick. Retry once with fresh login and the remembered QR URL.
      const fresh = await getLoggedInMoodleClient(credential, true);
      const retry = await fresh.client.get(qrUrl, { headers: { Referer: credential.moodleBaseUrl } });
      const retryHtml = String(retry.data || "");
      if (looksLikeLoginPage(retryHtml)) {
        return {
          ok: false,
          status: "login_failed",
          message: "App session did not stay logged in after retry. Check this account in /add.",
          finalUrl: retry.request?.res?.responseUrl || qrUrl,
          pageTitle: pageTitle(retryHtml),
          pageTextSample: pageTextSample(retryHtml)
        };
      }
      return await handleAttendancePage(fresh.client, qrUrl, retryHtml, retry.request?.res?.responseUrl || qrUrl);
    }

    return await handleAttendancePage(session.client, qrUrl, initialHtml, initial.request?.res?.responseUrl || qrUrl);
  } catch (error) {
    return {
      ok: false,
      status: "unknown",
      message: error instanceof Error ? error.message : "Could not check attendance."
    };
  }
}

async function handleAttendancePage(
  client: AxiosInstance,
  qrUrl: string,
  html: string,
  currentUrl: string
): Promise<AttendanceCheckResult> {
  const sample = pageTextSample(html);
  const title = pageTitle(html);

  if (looksAccepted(html)) {
    return {
      ok: true,
      status: looksAlreadyRecorded(html) ? "already_recorded" : "accepted",
      message: looksAlreadyRecorded(html) ? "Already recorded" : "Accepted",
      finalUrl: currentUrl,
      pageTitle: title,
      pageTextSample: sample
    };
  }

  if (looksExpiredOrDenied(html)) {
    return {
      ok: false,
      status: "expired_or_denied",
      message: "App says this QR/session is expired, closed, or not allowed. Scan the newest QR and retry.",
      finalUrl: currentUrl,
      pageTitle: title,
      pageTextSample: sample
    };
  }

  const form = buildAttendanceForm(html, currentUrl || qrUrl);
  if (!form) {
    if (looksAttendanceOverview(html, currentUrl)) {
      return {
        ok: true,
        status: "processed_unverified",
        message: "App processed the QR and opened the Moodle overview, but no explicit confirmation text was found.",
        finalUrl: currentUrl,
        pageTitle: title,
        pageTextSample: sample
      };
    }

    return {
      ok: false,
      status: "opened_no_form",
      message: "Opened the QR URL after login, but could not find the Moodle form or accepted message. Check debug text and adjust selectors.",
      finalUrl: currentUrl,
      pageTitle: title,
      pageTextSample: sample
    };
  }

  const submit = await client.request({
    url: form.action,
    method: form.method,
    data: form.method === "GET" ? undefined : form.body.toString(),
    params: form.method === "GET" ? Object.fromEntries(form.body.entries()) : undefined,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: currentUrl || qrUrl
    }
  });

  const submittedHtml = String(submit.data || "");
  const submittedSample = pageTextSample(submittedHtml);
  const submittedTitle = pageTitle(submittedHtml);
  const finalUrl = submit.request?.res?.responseUrl || form.action;

  if (looksAccepted(submittedHtml)) {
    return {
      ok: true,
      status: looksAlreadyRecorded(submittedHtml) ? "already_recorded" : "accepted",
      message: looksAlreadyRecorded(submittedHtml) ? "Already recorded" : "Accepted",
      finalUrl,
      pageTitle: submittedTitle,
      pageTextSample: submittedSample
    };
  }

  if (looksExpiredOrDenied(submittedHtml)) {
    return {
      ok: false,
      status: "expired_or_denied",
      message: "Moodle rejected the form. The QR may have expired or the session may be closed.",
      finalUrl,
      pageTitle: submittedTitle,
      pageTextSample: submittedSample
    };
  }

  return {
    ok: looksAttendanceOverview(submittedHtml, finalUrl),
    status: looksAttendanceOverview(submittedHtml, finalUrl) ? "processed_unverified" : "form_submit_failed",
    message: looksAttendanceOverview(submittedHtml, finalUrl)
      ? "App accepted the form submission and opened the Moodle overview, but no explicit confirmation text was found."
      : "Submitted a Moodle form, but could not verify acceptance. Check debug text and adjust selectors.",
    finalUrl,
    pageTitle: submittedTitle,
    pageTextSample: submittedSample
  };
}

function buildAttendanceForm(html: string, baseUrl: string): null | { action: string; method: "GET" | "POST"; body: URLSearchParams } {
  const $ = cheerio.load(html);
  const forms = $("form").toArray();

  let selected: AnyNode | undefined;
  for (const form of forms) {
    const $form = $(form);
    const formText = $form.text().toLowerCase();
    const action = ($form.attr("action") || "").toLowerCase();
    const hasAttendanceAction = action.includes("attendance.php") || action.includes("/mod/attendance/");
    const hasAttendanceChoice = formHasAttendanceChoice($, $form);
    if (
      hasAttendanceChoice &&
      (
        hasAttendanceAction ||
        formText.includes("present") ||
        formText.includes("attendance") ||
        formText.includes("có mặt") ||
        formText.includes("co mat")
      )
    ) {
      selected = form;
      break;
    }
  }

  if (!selected) return null;

  const $form = $(selected);
  const method = (($form.attr("method") || "post").toUpperCase() === "GET" ? "GET" : "POST") as "GET" | "POST";
  const actionRaw = $form.attr("action") || baseUrl;
  const action = new URL(actionRaw, baseUrl).toString();
  const body = new URLSearchParams();

  $form.find("input").each((_, input) => {
    const $input = $(input);
    const name = $input.attr("name");
    if (!name) return;

    const type = ($input.attr("type") || "text").toLowerCase();
    if (["button", "image", "file", "reset"].includes(type)) return;

    if (type === "radio") return;
    if (type === "checkbox" && !$input.attr("checked")) return;
    if (type === "submit") {
      if (!body.has(name)) body.set(name, $input.attr("value") || "");
      return;
    }

    body.set(name, $input.attr("value") || "");
  });

  const presentRadio = findPresentRadio($, $form);
  if (presentRadio) {
    body.set(presentRadio.name, presentRadio.value);
  } else {
    const firstRadio = $form.find('input[type="radio"][name]').first();
    const radioName = firstRadio.attr("name");
    if (radioName) body.set(radioName, firstRadio.attr("value") || "1");
  }

  $form.find("select").each((_, select) => {
    const $select = $(select);
    const name = $select.attr("name");
    if (!name) return;

    let selectedValue = $select.find("option:selected").attr("value") || "";
    $select.find("option").each((__, option) => {
      const text = $(option).text().trim().toLowerCase();
      if (text.includes("present") || text.includes("attend") || text.includes("có mặt") || text.includes("co mat")) {
        selectedValue = $(option).attr("value") || selectedValue;
      }
    });
    body.set(name, selectedValue);
  });

  return { action, method, body };
}

function formHasAttendanceChoice($: cheerio.CheerioAPI, $form: cheerio.Cheerio<AnyNode>) {
  if ($form.find('input[type="radio"][name]').length > 0) return true;

  let hasAttendanceOption = false;
  $form.find("select option").each((_, option) => {
    const text = $(option).text().trim().toLowerCase();
    if (text.includes("present") || text.includes("attend") || text.includes("có mặt") || text.includes("co mat")) {
      hasAttendanceOption = true;
    }
  });

  return hasAttendanceOption;
}

function findPresentRadio($: cheerio.CheerioAPI, $form: cheerio.Cheerio<AnyNode>): null | { name: string; value: string } {
  let result: null | { name: string; value: string } = null;

  $form.find('input[type="radio"][name]').each((_, input) => {
    if (result) return;
    const $input = $(input);
    const id = $input.attr("id");
    const name = $input.attr("name");
    if (!name) return;

    const value = $input.attr("value") || "1";
    const nearbyText = [
      id ? $form.find(`label[for="${cssEscape(id)}"]`).text() : "",
      $input.parent().text(),
      $input.closest("label").text(),
      $input.closest("tr").text(),
      $input.closest("div").text()
    ]
      .join(" ")
      .toLowerCase();

    if (nearbyText.includes("present") || nearbyText.includes("có mặt") || nearbyText.includes("co mat")) {
      result = { name, value };
    }
  });

  return result;
}

function cssEscape(value: string) {
  return value.replace(/(["\\])/g, "\\$1");
}

function looksLikeLoginPage(html: string) {
  const lower = html.toLowerCase();
  return lower.includes("name=\"username\"") && lower.includes("name=\"password\"") && lower.includes("login");
}

function containsLoginError(html: string) {
  const lower = stripHtml(html).toLowerCase();
  return lower.includes("invalid login") || lower.includes("incorrect") || lower.includes("username or password");
}

function looksAlreadyRecorded(html: string) {
  const text = stripHtml(html).toLowerCase();
  return (
    text.includes("already recorded") ||
    text.includes("already been recorded") ||
    text.includes("already been set") ||
    text.includes("already submitted") ||
    text.includes("attendance has already been set") ||
    text.includes("attendance has already") ||
    // Vietnamese
    text.includes("đã điểm danh") ||
    text.includes("đã được ghi nhận") ||
    text.includes("đã ghi nhận")
  );
}

function looksAccepted(html: string) {
  const text = stripHtml(html).toLowerCase();
  return (
    looksAlreadyRecorded(html) ||
    text.includes("attendance recorded") ||
    text.includes("attendance has been recorded") ||
    text.includes("successfully recorded") ||
    text.includes("attendance submitted") ||
    (text.includes("present") && text.includes("success")) ||
    // Vietnamese
    text.includes("điểm danh thành công") ||
    text.includes("ghi nhận điểm danh") ||
    text.includes("điểm danh đã được") ||
    text.includes("có mặt") && text.includes("thành công")
  );
}

function looksExpiredOrDenied(html: string) {
  const text = stripHtml(html).toLowerCase();
  return (
    text.includes("expired") ||
    text.includes("not available") ||
    text.includes("not open") ||
    text.includes("closed") ||
    text.includes("denied") ||
    text.includes("not allowed") ||
    text.includes("incorrect password") ||
    text.includes("invalid password") ||
    // Vietnamese
    text.includes("đã đóng") ||
    text.includes("không có sẵn") ||
    text.includes("hết hạn")
  );
}

function looksAttendanceOverview(html: string, currentUrl: string) {
  const url = currentUrl.toLowerCase();
  const title = pageTitle(html)?.toLowerCase() || "";
  const text = stripHtml(html).toLowerCase();

  return (
    url.includes("/mod/attendance/view.php") &&
    (title.includes("attendance") || text.includes("attendance")) &&
    !looksLikeLoginPage(html)
  );
}

function pageTitle(html: string) {
  const $ = cheerio.load(html);
  return $("title").text().trim() || undefined;
}

function pageTextSample(html: string) {
  return stripHtml(html).replace(/\s+/g, " ").trim().slice(0, 700);
}

function stripHtml(html: string) {
  return cheerio.load(html).text();
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, "");
}
