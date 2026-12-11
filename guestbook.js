import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const config = window.GUESTBOOK_CONFIG || {};
const root = document.querySelector("#guestbook");
const status = root.querySelector("#guestbookStatus");
const authPanel = root.querySelector("#guestbookAuth");
const choicesPanel = root.querySelector("#guestbookChoices");
const verifyPanel = root.querySelector("#guestbookVerify");
const contentPanel = root.querySelector("#guestbookContent");
const messagesPanel = root.querySelector("#guestbookMessages");
const signupForm = root.querySelector("#guestbookSignupForm");
const loginForm = root.querySelector("#guestbookLoginForm");
const postForm = root.querySelector("#guestbookPostForm");
const messageInput = root.querySelector("#guestbookMessage");
const authorNameInput = root.querySelector("#guestbookAuthorName");
const submitButtons = [...root.querySelectorAll('button[type="submit"]')];
const authChoices = [...root.querySelectorAll("[data-auth-mode]")];
const authForms = { login: loginForm, signup: signupForm };
let authMode = null;
let isAdmin = false;
// 全局 Supabase 客户端，供留言、回复、删除等函数共同使用
let supabase = null;
const isConfigured = Boolean(
  config.supabaseUrl &&
  config.supabaseAnonKey &&
  !config.supabaseUrl.includes("YOUR_PROJECT_ID") &&
  !config.supabaseAnonKey.includes("YOUR_SUPABASE")
);

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle("is-error", isError);
  status.hidden = !message;
}

function setBusy(form, busy) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = busy;
  button.setAttribute("aria-busy", String(busy));
}

function showGuestbook({ authenticated = false, verificationPending = false } = {}) {
  authPanel.hidden = authenticated || verificationPending;
  choicesPanel.hidden = authenticated || verificationPending || authMode !== null;
  Object.entries(authForms).forEach(([mode, form]) => {
    form.hidden = authenticated || verificationPending || authMode !== mode;
  });
  verifyPanel.hidden = !verificationPending;
  contentPanel.hidden = !authenticated;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function renderMessages(messages, canReply = false) {
  messagesPanel.replaceChildren();
  if (!messages.length) {
    const empty = document.createElement("p");
    empty.className = "guestbook-empty";
    empty.textContent = "还没有留言，欢迎留下第一条。";
    messagesPanel.append(empty);
    return;
  }

  messages.forEach((message) => {
    const article = document.createElement("article");
    article.className = "guestbook-message";
    const heading = document.createElement("div");
    heading.className = "guestbook-message-heading";
    const author = document.createElement("strong");
    author.textContent = message.display_name;
    const date = document.createElement("time");
    date.dateTime = message.created_at;
    date.textContent = formatDate(message.created_at);
    const body = document.createElement("p");
    body.textContent = message.message;
    heading.append(author, date);
    article.append(heading, body);

    if (message.owner_reply) {
      const reply = document.createElement("div");
      reply.className = "guestbook-reply";
      const replyHeading = document.createElement("div");
      replyHeading.className = "guestbook-reply-heading";
      const replyAuthor = document.createElement("strong");
      replyAuthor.textContent = "站长回复";
      replyHeading.append(replyAuthor);
      if (message.replied_at) {
        const replyDate = document.createElement("time");
        replyDate.dateTime = message.replied_at;
        replyDate.textContent = formatDate(message.replied_at);
        replyHeading.append(replyDate);
      }
      const replyBody = document.createElement("p");
      replyBody.textContent = message.owner_reply;
      reply.append(replyHeading, replyBody);
      article.append(reply);
    }

    if (canReply) {
      const replyForm = document.createElement("form");
      replyForm.className = "guestbook-reply-form";
      const replyLabel = document.createElement("label");
      replyLabel.textContent = message.owner_reply ? "编辑站长回复" : "回复这条留言";
      const replyInput = document.createElement("textarea");
      replyInput.rows = 3;
      replyInput.maxLength = 2000;
      replyInput.required = true;
      replyInput.value = message.owner_reply || "";
      replyInput.placeholder = "输入对这条留言的回复";
      const replyButton = document.createElement("button");
      replyButton.className = "button button-secondary";
      replyButton.type = "submit";
      replyButton.textContent = message.owner_reply ? "保存回复" : "发布回复";
      replyForm.append(replyLabel, replyInput, replyButton);
      replyForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const replyText = replyInput.value.trim();
        if (!replyText) {
          setStatus("回复内容不能为空。", true);
          replyInput.focus();
          return;
        }

        setBusy(replyForm, true);
        setStatus("正在保存回复…");
        const { error } = await supabase
          .from("guestbook_messages")
          .update({
            owner_reply: replyText,
            replied_at: new Date().toISOString()
          })
          .eq("id", message.id);
        setBusy(replyForm, false);

        if (error) {
          showError(error, "保存回复失败。");
          return;
        }

        await loadMessages();
        setStatus("回复已展示在留言下方。");
      });
      article.append(replyForm);
    }

    // 站长专属：删除留言
if (canReply) {
  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "guestbook-delete-button";
  deleteButton.textContent = "删除留言";

  deleteButton.addEventListener("click", async () => {
    const confirmed = window.confirm(
      `确定删除 ${message.display_name} 的这条留言吗？\n删除后无法恢复。`
    );

    if (!confirmed) return;

    deleteButton.disabled = true;
    deleteButton.textContent = "正在删除…";
    setStatus("正在删除留言…");

    try {
      // 检查 Supabase 客户端
      if (!supabase) {
        throw new Error("Supabase 客户端尚未初始化，请刷新页面。");
      }

      // 再次验证当前登录账号
      const { data: userData, error: userError } =
        await supabase.auth.getUser();

      if (userError) throw userError;

      if (
        userData.user?.email?.toLowerCase() !== "yql025@foxmail.com" ||
        !userData.user?.email_confirmed_at
      ) {
        throw new Error("当前账号不是经过验证的站长账号。");
      }

      // 执行删除
      const { data, error } = await supabase
        .from("guestbook_messages")
        .delete()
        .eq("id", message.id)
        .select("id")
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        throw new Error(
          "没有删除任何记录，请检查 Supabase DELETE 权限及 RLS 策略。"
        );
      }

      // 重新加载留言
      await loadMessages();

      setStatus("留言已成功删除。");

    } catch (error) {
      console.error("删除留言失败：", error);
      showError(error, "删除留言失败，请检查数据库权限。");

    } finally {
      deleteButton.disabled = false;
      deleteButton.textContent = "删除留言";
    }
  });

  article.append(deleteButton);
}

    messagesPanel.append(article);
  });
}

function showError(error, fallback) {
  console.error(fallback, error);
  setStatus(error?.message || fallback, true);
}

authChoices.forEach((button) => {
  button.addEventListener("click", () => {
    authMode = button.dataset.authMode;
    setStatus(isConfigured ? "" : "留言服务尚未完成配置，暂不可注册或登录。");
    showGuestbook();
  });
});

root.querySelectorAll(".guestbook-back").forEach((button) => {
  button.addEventListener("click", () => {
    authMode = null;
    setStatus(isConfigured ? "" : "留言服务尚未完成配置，暂不可注册或登录。");
    showGuestbook();
  });
});

if (!isConfigured) {
  showGuestbook();
  setStatus("留言板尚未完成服务配置，暂不可用。");
  messagesPanel.replaceChildren();
  const unavailable = document.createElement("p");
  unavailable.className = "guestbook-empty";
  unavailable.textContent = "服务配置完成后，留言与回复将在这里显示。";
  messagesPanel.append(unavailable);
  submitButtons.forEach((button) => {
    button.disabled = true;
  });
} else {
  supabase = createClient(
  config.supabaseUrl,
  config.supabaseAnonKey
);
  let verificationPending = false;

  async function loadMessages() {
    setStatus("正在加载留言…");
    const { data, error } = await supabase
      .from("guestbook_messages")
      .select("id, display_name, message, created_at, owner_reply, replied_at")
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      showError(error, "加载留言失败。");
      return;
    }

    renderMessages(data, isAdmin);
    setStatus("");
  }

  async function updateSession(session) {
    if (!session) {
      isAdmin = false;
      showGuestbook({ verificationPending });
      await loadMessages();
      return;
    }

    const { data, error } = await supabase.auth.getUser();
    if (error) {
      showGuestbook();
      showError(error, "无法确认账号状态，请重新登录。");
      return;
    }

    if (!data.user?.email_confirmed_at) {
      isAdmin = false;
      verificationPending = true;
      await supabase.auth.signOut();
      showGuestbook({ verificationPending: true });
      await loadMessages();
      return;
    }

    verificationPending = false;
    isAdmin = data.user.email?.toLowerCase() === "yql025@foxmail.com";
    authMode = null;
    showGuestbook({ authenticated: true });
    root.querySelector("#guestbookAccountLabel").textContent = isAdmin
      ? `站长已登录：${data.user.email}`
      : `已登录：${data.user.email}`;
    authorNameInput.value = data.user.user_metadata?.display_name || "";
    await loadMessages();
  }

  signupForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setBusy(signupForm, true);
    setStatus("正在创建账号…");
    const formData = new FormData(signupForm);
    const { data, error } = await supabase.auth.signUp({
      email: String(formData.get("email")).trim(),
      password: String(formData.get("password")),
      options: {
        data: { display_name: String(formData.get("displayName")).trim() },
        emailRedirectTo: window.location.href.split("#")[0] + "#guestbook"
      }
    });
    setBusy(signupForm, false);

    if (error) {
      showError(error, "注册失败。");
      return;
    }

    signupForm.reset();
    if (data.session) {
      await updateSession(data.session);
    } else {
      verificationPending = true;
      showGuestbook({ verificationPending: true });
      setStatus("");
    }
  });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setBusy(loginForm, true);
    setStatus("正在登录…");
    const formData = new FormData(loginForm);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: String(formData.get("email")).trim(),
      password: String(formData.get("password"))
    });
    setBusy(loginForm, false);

    if (error) {
      showError(error, "登录失败。");
      return;
    }

    loginForm.reset();
    await updateSession(data.session);
  });

  postForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setBusy(postForm, true);
    setStatus("正在发表留言…");
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user?.email_confirmed_at) {
      setBusy(postForm, false);
      showGuestbook();
      showError(userError || new Error("请先验证邮箱并重新登录。"), "账号验证失败。");
      return;
    }

    const { error } = await supabase.from("guestbook_messages").insert({
      user_id: userData.user.id,
      display_name: authorNameInput.value.trim(),
      message: messageInput.value.trim()
    });
    setBusy(postForm, false);

    if (error) {
      showError(error, "发表留言失败。");
      return;
    }

    messageInput.value = "";
    await loadMessages();
    setStatus("留言已发表，将于次日北京时间 09:00 汇总发送。");
  });

  root.querySelector("#guestbookLogout").addEventListener("click", async () => {
    const { error } = await supabase.auth.signOut();
    if (error) {
      showError(error, "退出登录失败。");
      return;
    }
    verificationPending = false;
    authMode = null;
    await updateSession(null);
  });

  supabase.auth.onAuthStateChange((_event, session) => {
    window.setTimeout(() => {
      void updateSession(session);
    }, 0);
  });

  supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      showError(error, "无法读取登录状态。");
      return;
    }
    return updateSession(data.session);
  }).catch((error) => showError(error, "无法读取登录状态。"));
}
