"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { studentSupabase } from "@/lib/supabase-student";
import { subscribeToPush } from "@/lib/push-client";

type Question = {
  id: string;
  subject: string;
  content: string;
  answer: string | null;
  created_at: string;
  answer_attachment_paths: string[];
};

const allowedTypes = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "image/jpeg",
  "image/png",
  "image/webp",
];

export default function Home() {
  const [subject, setSubject] = useState("数学");
  const [content, setContent] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [tab, setTab] = useState("post");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pushSubscription, setPushSubscription] =
    useState<PushSubscriptionJSON | null>(null);
  const [pushMessage, setPushMessage] = useState("");

  async function loadQuestions() {
    setLoading(true);
    setError("");

    const { data, error } = await supabase
      .from("questions")
      .select(
        "id, subject, content, answer, created_at, answer_attachment_paths"
      )
      .eq("status", "answered")
      .eq("is_published", true)
      .order("created_at", { ascending: false });

    if (error) {
      setError("質問の取得に失敗しました：" + error.message);
    } else {
      setQuestions(
        (data ?? []).map((q) => ({
          ...q,
          answer_attachment_paths:
            q.answer_attachment_paths ?? [],
        }))
      );
    }

    setLoading(false);
  }

  useEffect(() => {
    loadQuestions();
  }, []);

  async function enableNotifications() {
    try {
      setPushMessage("通知を設定しています...");

      const subscription = await subscribeToPush();

      setPushSubscription(subscription);
      setPushMessage("通知を受け取る設定ができました。");
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "通知設定に失敗しました。";

      setPushMessage(message);
    }
  }

  async function submitQuestion(
    e: React.FormEvent<HTMLFormElement>
  ) {
    e.preventDefault();

    if (!content.trim()) {
      alert("質問内容を入力してください。");
      return;
    }

    if (selectedFiles.length > 3) {
      alert("添付できるファイルは最大3個です。");
      return;
    }

    for (const file of selectedFiles) {
      if (!allowedTypes.includes(file.type)) {
        alert(`${file.name} は対応していないファイル形式です。`);
        return;
      }

      if (file.size > 20 * 1024 * 1024) {
        alert(`${file.name} は20MBを超えています。`);
        return;
      }
    }

    setLoading(true);

    const questionId = crypto.randomUUID();
    const uploadedPaths: string[] = [];
    let teacherNotificationMessage = "";

    // 通知先を登録するための本人確認トークン
    const notificationToken = pushSubscription
      ? Array.from(crypto.getRandomValues(new Uint8Array(32)))
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("")
      : null;

    // トークンそのものではなく、ハッシュ値を保存する
    let notificationTokenHash: string | null = null;

    if (notificationToken) {
      const tokenBytes = new TextEncoder().encode(notificationToken);
      const hashBuffer = await crypto.subtle.digest(
        "SHA-256",
        tokenBytes
      );

      notificationTokenHash = Array.from(
        new Uint8Array(hashBuffer)
      )
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
    }

    try {
      for (const file of selectedFiles) {
        const extension = file.name.includes(".")
          ? file.name.split(".").pop()
          : "file";

        const path = `questions/${questionId}/${crypto.randomUUID()}.${extension}`;

        const { error: uploadError } = await studentSupabase.storage
          .from("attachments")
          .upload(path, file, {
            contentType: file.type,
            upsert: false,
          });

        if (uploadError) {
          throw new Error(
            "ファイルアップロード：" + uploadError.message
          );
        }

        uploadedPaths.push(path);
      }

      const { error: insertError } = await studentSupabase
        .from("questions")
        .insert({
          id: questionId,
          subject,
          content: content.trim(),
          attachment_paths: uploadedPaths,
          notification_token_hash: notificationTokenHash,
        });

      if (insertError) {
        throw new Error(
          "質問データ保存：" + insertError.message
        );
      }

      // 先生の端末へ、質問内容を含めない通知を送る
      try {
        const response = await fetch("/api/push/notify-teacher", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questionId }),
        });
        const result = await response.json().catch(() => null);

        if (!response.ok || !result?.success) {
          throw new Error(result?.error ?? "通知を送信できませんでした。");
        }
        if (!result.configured) {
          teacherNotificationMessage = "先生用ページで通知を有効にすると、次回から通知が届きます。";
        } else if (result.sent === 0 && !result.alreadyNotified) {
          teacherNotificationMessage = "先生への通知が届かない場合があるため、先生用ページも確認してください。";
        }
      } catch (teacherNotificationError) {
        console.error("先生への通知に失敗しました。", teacherNotificationError);
        teacherNotificationMessage = "先生への通知が届かない場合があるため、先生用ページも確認してください。";
      }
      // 質問の保存後に通知先を登録する
      if (notificationToken && pushSubscription) {
        try {
          const response = await fetch("/api/push/subscribe", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              subscription: pushSubscription,
              questionId,
              token: notificationToken,
            }),
          });

          if (!response.ok) {
            console.error(
              "通知先の登録に失敗しました：",
              await response.text()
            );

            setPushMessage(
              "質問は投稿できましたが、回答通知の登録に失敗しました。"
            );
          } else {
            setPushMessage("この質問への回答通知を登録しました。");
          }
        } catch (notificationError) {
          console.error(
            "通知先の登録に失敗しました：",
            notificationError
          );

          setPushMessage(
            "質問は投稿できましたが、回答通知の登録に失敗しました。"
          );
        }
      }

      setContent("");
      setSelectedFiles([]);

      const fileInput = document.getElementById(
        "question-files"
      ) as HTMLInputElement | null;

      if (fileInput) {
        fileInput.value = "";
      }

      alert(
        `質問を投稿しました！\n\n通知が届かない場合があるので、こまめに回答が来ているか確認してください。${teacherNotificationMessage ? `\n\n${teacherNotificationMessage}` : ""}`,
      );

      setTab("list");
      await loadQuestions();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "不明なエラー";

      alert("投稿に失敗しました：" + message);
    } finally {
      setLoading(false);
    }
  }

  // 回答の添付ファイルを開く
  async function openAnswerAttachment(path: string) {
    const { data, error } = await studentSupabase.storage
      .from("attachments")
      .createSignedUrl(path, 60);

    if (error) {
      alert("ファイルを開けませんでした：" + error.message);
      return;
    }

    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-800">
      <header className="bg-blue-900 px-6 py-7 text-white">
        <div className="mx-auto max-w-3xl">
          <p className="text-sm text-blue-200">
            STUDY SUPPORT
          </p>

          <h1 className="mt-1 text-3xl font-bold">
            質問箱
          </h1>

          <p className="mt-2 text-sm text-blue-100">
            分からないことを、気軽に質問しよう。
          </p>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-5 py-8">
        <div className="mb-7 grid grid-cols-3 gap-2">
          <button
            onClick={() => setTab("post")}
            className={`rounded-xl py-4 font-bold ${
              tab === "post"
                ? "bg-blue-700 text-white"
                : "bg-white text-slate-600"
            }`}
          >
            質問する
          </button>

          <button
            onClick={() => {
              setTab("list");
              loadQuestions();
            }}
            className={`rounded-xl py-4 font-bold ${
              tab === "list"
                ? "bg-blue-700 text-white"
                : "bg-white text-slate-600"
            }`}
          >
            質問一覧
          </button>

          <button
            onClick={() => {
              window.location.href = "/login";
            }}
            className="rounded-xl bg-white py-4 font-bold text-slate-600"
          >
            先生用
          </button>
        </div>

        {tab === "post" && (
          <section className="rounded-2xl bg-white p-6 shadow-sm">
            <h2 className="mb-2 text-xl font-bold">
              質問を投稿する
            </h2>

            <p className="mb-6 text-sm text-slate-500">
              名前を入力する必要はありません。
            </p>

            <div className="mb-6 rounded-xl bg-blue-50 p-4">
              <p className="mb-2 font-bold text-blue-900">
                回答通知の設定
              </p>

              <p className="mb-3 text-sm text-blue-800">
                先生から回答が届いたときに、この端末で通知を受け取れます。
              </p>

              <button
                type="button"
                onClick={enableNotifications}
                className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white"
              >
                通知を有効にする
              </button>

              {pushMessage && (
                <p className="mt-3 text-sm text-blue-900">
                  {pushMessage}
                </p>
              )}
            </div>

            <form onSubmit={submitQuestion}>
              <label className="mb-2 block font-semibold">
                教科
              </label>

              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="mb-5 w-full rounded-lg border border-slate-300 p-3"
              >
                <option>数学</option>
                <option>英語</option>
                <option>国語</option>
                <option>理科</option>
                <option>社会</option>
                <option>その他</option>
              </select>

              <label className="mb-2 block font-semibold">
                質問内容
              </label>

              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="分からないところを書いてください。"
                rows={7}
                className="mb-5 w-full rounded-lg border border-slate-300 p-3"
              />

              <label className="mb-2 block font-semibold">
                添付ファイル（任意）
              </label>

              <input
                id="question-files"
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.webp"
                onChange={(e) => {
                  const files = Array.from(
                    e.target.files ?? []
                  );

                  if (files.length > 3) {
                    alert("添付できるファイルは最大3個です。");
                    e.target.value = "";
                    setSelectedFiles([]);
                    return;
                  }

                  if (
                    files.some(
                      (file) => file.size > 20 * 1024 * 1024
                    )
                  ) {
                    alert("1ファイルのサイズは20MB以下にしてください。");
                    e.target.value = "";
                    setSelectedFiles([]);
                    return;
                  }

                  setSelectedFiles(files);
                }}
                className="mb-3 w-full rounded-lg border border-slate-300 p-3"
              />

              <p className="mb-5 text-sm text-slate-500">
                PDF・Word・Excel・PowerPoint・画像に対応
                （最大3ファイル、1ファイル20MBまで）
              </p>

              {selectedFiles.length > 0 && (
                <div className="mb-5 rounded-lg bg-slate-50 p-3">
                  <p className="mb-2 font-semibold">
                    選択中のファイル
                  </p>

                  {selectedFiles.map((file, index) => (
                    <p key={index} className="text-sm text-slate-600">
                      {file.name}
                    </p>
                  ))}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-blue-700 py-4 font-bold text-white disabled:opacity-50"
              >
                {loading ? "投稿しています..." : "質問を投稿する"}
              </button>
            </form>
          </section>
        )}

        {tab === "list" && (
          <section>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold">質問一覧</h2>
              <button
                type="button"
                onClick={() => void loadQuestions()}
                disabled={loading}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-bold text-slate-700 disabled:opacity-50"
              >
                {loading ? "更新中..." : "更新"}
              </button>
            </div>

            {loading ? (
              <p>読み込み中...</p>
            ) : error ? (
              <p className="text-red-600">{error}</p>
            ) : questions.length === 0 ? (
              <div className="rounded-xl bg-white p-8 text-center text-slate-500">
                まだ回答済みの質問はありません。
              </div>
            ) : (
              <div className="space-y-4">
                {questions.map((q) => (
                  <article
                    key={q.id}
                    className="rounded-xl bg-white p-5 shadow-sm"
                  >
                    <span className="rounded-full bg-blue-100 px-3 py-1 text-sm font-bold text-blue-800">
                      {q.subject}
                    </span>

                    <p className="mt-4 whitespace-pre-wrap">
                      {q.content}
                    </p>

                    <p className="mt-3 text-xs text-slate-400">
                      {new Date(q.created_at).toLocaleString("ja-JP")}
                    </p>

                    <div className="mt-5 rounded-lg bg-green-50 p-4">
                      <p className="mb-2 font-bold text-green-800">
                        先生からの回答
                      </p>

                      <p className="whitespace-pre-wrap">
                        {q.answer}
                      </p>

                      {q.answer_attachment_paths.length > 0 && (
                        <div className="mt-4 border-t border-green-200 pt-4">
                          <p className="mb-3 font-bold text-green-900">
                            先生からの添付ファイル
                          </p>

                          <div className="space-y-2">
                            {q.answer_attachment_paths.map(
                              (path, index) => {
                                const fileName =
                                  path.split("/").pop() ?? "添付ファイル";

                                return (
                                  <div
                                    key={path}
                                    className="flex items-center justify-between gap-3 rounded-lg bg-white p-3"
                                  >
                                    <span className="break-all text-sm text-slate-700">
                                      ファイル {index + 1}：{fileName}
                                    </span>

                                    <button
                                      onClick={() =>
                                        openAnswerAttachment(path)
                                      }
                                      className="shrink-0 rounded-lg bg-green-700 px-4 py-2 text-sm font-bold text-white"
                                    >
                                      開く
                                    </button>
                                  </div>
                                );
                              }
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        <p className="mt-8 text-center text-xs text-slate-400">
          匿名質問箱
        </p>
      </div>
    </main>
  );
}
