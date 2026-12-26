/**
 * Benlich Phase 4 最小 GAS（定期リマインド / まとめ通知配信 / Supabase スリープ防止）
 *
 * 【必要権限】UrlFetchApp / PropertiesService / ScriptApp（Gmail・カレンダー等の権限は一切不要）
 *
 * 【セットアップ手順】
 * 1. https://script.google.com で新規プロジェクトを作成し、このファイルの内容を Code.gs に貼り付ける。
 * 2. 「プロジェクトの設定」→ タイムゾーンが「(GMT+09:00) 日本標準時 (Asia/Tokyo)」であることを確認。
 * 3. 「スクリプト プロパティ」に以下 2 件を登録:
 *    - BENLICH_BASE_URL : 308 リダイレクトが発生しない正規 URL（末尾 / なし。例: https://xxxx.vercel.app）
 *    - GAS_API_SECRET   : Vercel 環境変数 GAS_API_SECRET と同一のシークレット
 * 4. 関数「runKeepalive」を選択して実行し、権限承認後に 200 OK ログが出ることを確認。
 * 5. 関数「setupTriggers」を 1 回実行すると、毎日 4 本の定期トリガー（JST 固定）が登録される。
 */

var MANAGED_TRIGGER_HANDLERS = [
  "runMorningReminder",
  "runEveningReminder",
  "runMonthEndCheck",
  "runDigestDelivery",
];

function getRequiredConfig_() {
  var props = PropertiesService.getScriptProperties();
  var rawBaseUrl = (props.getProperty("BENLICH_BASE_URL") || "").trim();
  var secret = (props.getProperty("GAS_API_SECRET") || "").trim();

  if (!rawBaseUrl) {
    throw new Error("Script Property BENLICH_BASE_URL is not set.");
  }
  if (!secret) {
    throw new Error("Script Property GAS_API_SECRET is not set.");
  }

  var baseUrl = rawBaseUrl.replace(/\/+$/, "");
  return { baseUrl: baseUrl, secret: secret };
}

function callBenlichApi_(path, payload) {
  var cfg = getRequiredConfig_();
  var url = cfg.baseUrl + path;

  var response = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: {
      Authorization: "Bearer " + cfg.secret,
    },
    payload: JSON.stringify(payload || {}),
    muteHttpExceptions: true,
    followRedirects: false,
  });

  var status = response.getResponseCode();
  var bodyText = response.getContentText();

  if (status >= 300 && status < 400) {
    var location = response.getHeaders()["Location"] || response.getHeaders()["location"] || "";
    console.error(
      "[Benlich GAS] Redirect detected (" +
        status +
        ") on " +
        path +
        ". Check BENLICH_BASE_URL (must be canonical URL without trailing slash). Location=" +
        location
    );
    throw new Error("Unexpected HTTP redirect: " + status);
  }

  if (status < 200 || status >= 300) {
    console.error(
      "[Benlich GAS] Request failed (" + status + ") on " + path + ": " + bodyText
    );
    throw new Error("HTTP " + status + " on " + path);
  }

  console.log("[Benlich GAS] OK (" + status + ") on " + path + ": " + bodyText);
  return bodyText;
}

/** 朝 8 時台：帰宅入力・期限間近食材・当日期限家事 */
function runMorningReminder() {
  return callBenlichApi_("/api/cron/reminders", { slot: "morning" });
}

/** 夕 17 時台：当日の帰宅予定未入力リマインド */
function runEveningReminder() {
  return callBenlichApi_("/api/cron/reminders", { slot: "evening" });
}

/** 19 時台：月末日のみ未精算共有費リマインド（サーバー側で JST 月末判定） */
function runMonthEndCheck() {
  return callBenlichApi_("/api/cron/reminders", { slot: "month_end" });
}

/** 20 時台：まとめ通知（digest）キューの集約配信 */
function runDigestDelivery() {
  return callBenlichApi_("/api/cron/digest", {});
}

/** 手動疎通テスト・Supabase スリープ防止確認用 */
function runKeepalive() {
  return callBenlichApi_("/api/cron/reminders", { slot: "keepalive" });
}

/**
 * 毎日 4 本の時間主導トリガー（Asia/Tokyo 固定）を重複なしで再登録する。
 * ※ 対象 4 関数以外のトリガーは削除しない。
 * ※ GAS の atHour(N) は N:00〜N:59 のいずれかの時刻で実行される。
 */
function setupTriggers() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    var handler = existing[i].getHandlerFunction();
    if (MANAGED_TRIGGER_HANDLERS.indexOf(handler) !== -1) {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }

  ScriptApp.newTrigger("runMorningReminder")
    .timeBased()
    .inTimezone("Asia/Tokyo")
    .everyDays(1)
    .atHour(8)
    .create();

  ScriptApp.newTrigger("runEveningReminder")
    .timeBased()
    .inTimezone("Asia/Tokyo")
    .everyDays(1)
    .atHour(17)
    .create();

  ScriptApp.newTrigger("runMonthEndCheck")
    .timeBased()
    .inTimezone("Asia/Tokyo")
    .everyDays(1)
    .atHour(19)
    .create();

  ScriptApp.newTrigger("runDigestDelivery")
    .timeBased()
    .inTimezone("Asia/Tokyo")
    .everyDays(1)
    .atHour(20)
    .create();

  console.log(
    "[Benlich GAS] Registered 4 daily triggers in Asia/Tokyo (08:00 / 17:00 / 19:00 / 20:00)."
  );
}
