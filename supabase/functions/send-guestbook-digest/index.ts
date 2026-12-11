import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const jsonResponse = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character] as string);

function getShanghaiDayBounds(now: Date) {
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const parts = Object.fromEntries(dateParts.map(({ type, value }) => [type, value]));
  const todayStart = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day)
  ) - 8 * 60 * 60 * 1000;
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const yesterdayParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date(yesterdayStart + 12 * 60 * 60 * 1000));
  const yesterdayValues = Object.fromEntries(
    yesterdayParts.map(({ type, value }) => [type, value])
  );
  const yesterdayDate = `${yesterdayValues.year}-${yesterdayValues.month}-${yesterdayValues.day}`;

  return {
    todayStart: new Date(todayStart).toISOString(),
    yesterdayStart: new Date(yesterdayStart).toISOString(),
    yesterdayDate,
    yesterdayLabel: new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date(yesterdayStart + 12 * 60 * 60 * 1000))
  };
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const cronSecret = Deno.env.get("CRON_SECRET");
  if (!cronSecret) {
    console.error("Missing CRON_SECRET.");
    return jsonResponse(500, { error: "Digest service is not configured." });
  }
  if (request.headers.get("x-cron-secret") !== cronSecret) {
    return jsonResponse(401, { error: "Unauthorized" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const mailTo = Deno.env.get("MAIL_TO");
  const mailFrom = Deno.env.get("RESEND_FROM");
  if (!supabaseUrl || !serviceRoleKey || !resendApiKey || !mailTo || !mailFrom) {
    console.error("One or more digest service secrets are missing.");
    return jsonResponse(500, { error: "Digest service is not configured." });
  }

  const { todayStart, yesterdayLabel, yesterdayDate } = getShanghaiDayBounds(new Date());
  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false }
  });
  const { data: messages, error: queryError } = await supabase
    .from("guestbook_messages")
    .select("id, display_name, message, created_at")
    .lt("created_at", todayStart)
    .is("digest_sent_at", null)
    .order("created_at", { ascending: true });

  if (queryError) {
    console.error("Could not load guestbook messages for digest.", queryError);
    return jsonResponse(500, { error: "Could not load guestbook messages." });
  }
  if (!messages?.length) {
    return jsonResponse(200, { sent: false, count: 0 });
  }

  const formatMessageDate = (value: string) =>
    new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      dateStyle: "short",
      timeStyle: "short"
    }).format(new Date(value));
  const htmlMessages = messages.map((message) => `
    <article style="padding:16px 0;border-bottom:1px solid #e5e9e6">
      <p style="margin:0 0 8px;color:#347262">
        <strong>${escapeHtml(message.display_name)}</strong>
        <span style="color:#83918b;font-size:12px">${escapeHtml(formatMessageDate(message.created_at))}</span>
      </p>
      <p style="margin:0;white-space:pre-wrap">${escapeHtml(message.message)}</p>
    </article>
  `).join("");
  const plainMessages = messages.map((message) =>
    `${message.display_name} (${formatMessageDate(message.created_at)})\n${message.message}`
  ).join("\n\n---\n\n");
  const subject = `留言板日报：${yesterdayLabel}（${messages.length} 条）`;
  const emailHeaders = new Headers();
  emailHeaders.set("Authorization", ["Bearer", resendApiKey].join(" "));
  emailHeaders.set("Content-Type", "application/json");
  emailHeaders.set("Idempotency-Key", `guestbook-digest-${yesterdayDate}`);
  const emailResponse = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: emailHeaders,
    body: JSON.stringify({
      from: mailFrom,
      to: [mailTo],
      subject,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.7;color:#172c28"><h2>${escapeHtml(subject)}</h2><p>包含前一日及此前尚未成功发送的留言。</p>${htmlMessages}</div>`,
      text: `${subject}\n包含前一日及此前尚未成功发送的留言。\n\n${plainMessages}`
    })
  });

  if (!emailResponse.ok) {
    const responseBody = await emailResponse.text();
    console.error("Resend rejected the guestbook digest.", responseBody);
    return jsonResponse(502, { error: "Email delivery failed." });
  }

  const messageIds = messages.map(({ id }) => id);
  const { error: updateError } = await supabase
    .from("guestbook_messages")
    .update({ digest_sent_at: new Date().toISOString() })
    .in("id", messageIds)
    .is("digest_sent_at", null);

  if (updateError) {
    console.error("Email was accepted, but digest records could not be marked as sent.", updateError);
    return jsonResponse(500, { error: "Email was sent, but digest status could not be saved." });
  }

  return jsonResponse(200, { sent: true, count: messages.length });
});
