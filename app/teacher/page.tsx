"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { subscribeToPush } from "@/lib/push-client";

type Question = {
  id: string;
  subject: string;
  content: string;
  answer: string | null;
  status: string;
  created_at: string;
  answered_at: string | null;
  attachment_paths: string[];
  answer_attachment_paths: string[];
  is_published: boolean;
};

type FilterType = "all" | "waiting" | "answered";

const ALLOWED_FILE_TYPES =
  ".ppt,.pptx,.pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png";

function sortQuestions(list: Question[]) {
  return [...list].sort((a, b) => {
    const aTime = a.answered_at ? new Date(a.answered_at).getTime() : 0;
    const bTime = b.answered_at ? new Date(b.answered_at).getTime() : 0;

    return (
      bTime - aTime ||
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  });
}

export default function TeacherPage() {
  const router = useRouter();

  const [questions, setQuestions] = useState<Question[]>([]);
  const [answerInputs, setAnswerInputs] = useState<Record<string, string>>({});
  const [answerFiles, setAnswerFiles] = useState<Record<string, File[]>>({});
  const [editingIds, setEditingIds] = useState<string[]>([]);
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [deletingIds, setDeletingIds] = useState<string[]>([]);
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [filter, setFilter] = useState<FilterType>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [teacherPushMessage, setTeacherPushMessage] = useState("");
  const [enablingTeacherPush, setEnablingTeacherPush] = useState(false);

  useEffect(() => {
    async function checkAccess() {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();

      if (error || !user) {
        router.replace("/login");
        return;
      }

      const { data: roleData, error: roleError } = await supabase
        .from("teacher_roles")
        .select("role")
        .eq("user_id", user.id)
        .maybeSingle();

      if (roleError || !roleData) {
        router.replace("/");
        return;
      }

      setRole(roleData.role);

      const { data, error: questionError } = await supabase
        .from("questions")
        .select(
          "id, subject, content, answer, status, created_at, answered_at, attachment_paths, answer_attachment_paths, is_published",
        )
        .order("answered_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false });

      if (questionError) {
        setMessage("質問の取得に失敗しました：" + questionError.message);
      } else {
        const loadedQuestions = (data ?? []).map((question) => ({
          ...question,
          attachment_paths: question.attachment_paths ?? [],
          answer_attachment_paths: question.answer_attachment_paths ?? [],
        }));

        setQuestions(sortQuestions(loadedQuestions));
      }

      setLoading(false);
    }

    void checkAccess();
  }, [router]);

  function startEditing(question: Question) {
    setAnswerInputs((current) => ({
      ...current,
      [question.id]: question.answer ?? "",
    }));

    setEditingIds((current) =>
      current.includes(question.id) ? current : [...current, question.id],
    );
  }

  function cancelEditing(id: string) {
    setEditingIds((current) =>
      current.filter((editingId) => editingId !== id),
    );

    setAnswerInputs((current) => ({
      ...current,
      [id]: "",
    }));

    setAnswerFiles((current) => ({
      ...current,
      [id]: [],
    }));
  }

  function handleFileChange(id: string, files: FileList | null) {
    if (!files) return;

    const selectedFiles = Array.from(files);

    setAnswerFiles((current) => ({
      ...current,
      [id]: [...(current[id] ?? []), ...selectedFiles],
    }));
  }

  function removeSelectedFile(questionId: string, index: number) {
    setAnswerFiles((current) => ({
      ...current,
      [questionId]: (current[questionId] ?? []).filter(
        (_, fileIndex) => fileIndex !== index,
      ),
    }));
  }

  async function sendAnswerNotification(
    questionId: string,
  ): Promise<number | null> {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        setMessage("通知エラー：ログイン状態を確認できません。");
        return null;
      }

      const response = await fetch("/api/push/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ questionId }),
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        setMessage(
          `通知エラー（${response.status}）：${result?.error ?? "送信に失敗しました。"}`,
        );
        return null;
      }

      return typeof result?.sent === "number" ? result.sent : 0;
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : "接続できませんでした。";
      setMessage(`通知エラー：${reason}`);
      return null;
    }
  }

  async function refreshQuestions() {
    setRefreshing(true);
    setMessage("");

    const { data, error } = await supabase
      .from("questions")
      .select(
        "id, subject, content, answer, status, created_at, answered_at, attachment_paths, answer_attachment_paths, is_published",
      )
      .order("answered_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false });

    if (error) {
      setMessage("質問の取得に失敗しました：" + error.message);
    } else {
      const loadedQuestions = (data ?? []).map((question) => ({
        ...question,
        attachment_paths: question.attachment_paths ?? [],
        answer_attachment_paths: question.answer_attachment_paths ?? [],
      }));
      setQuestions(sortQuestions(loadedQuestions));
    }

    setRefreshing(false);
  }

  async function enableTeacherNotifications() {
    setEnablingTeacherPush(true);
    setTeacherPushMessage("通知を設定しています...");

    try {
      const subscription = await subscribeToPush();
      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        throw new Error("ログイン状態を確認できません。もう一度ログインしてください。");
      }

      const response = await fetch("/api/push/teacher-subscribe", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ subscription }),
      });
      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(result?.error ?? "通知を登録できませんでした。");
      }

      setTeacherPushMessage("この端末で新しい質問の通知を受け取れます。");
    } catch (error) {
      setTeacherPushMessage(
        error instanceof Error ? error.message : "通知設定に失敗しました。",
      );
    } finally {
      setEnablingTeacherPush(false);
    }
  }

  async function submitAnswer(id: string) {
    const answer = answerInputs[id]?.trim();

    if (!answer) {
      alert("回答を入力してください。");
      return;
    }

    if (savingIds.includes(id)) return;

    const question = questions.find((item) => item.id === id);

    if (!question) {
      alert("質問が見つかりません。");
      return;
    }

    setSavingIds((current) => [...current, id]);

    const selectedFiles = answerFiles[id] ?? [];
    const uploadedPaths: string[] = [];

    try {
      for (const file of selectedFiles) {
        const extension = file.name.includes(".")
          ? file.name.split(".").pop()?.toLowerCase() || "file"
          : "file";

        const path = `answers/${id}/${crypto.randomUUID()}/answer.${extension}`;

        const { error: uploadError } = await supabase.storage
          .from("attachments")
          .upload(path, file, {
            cacheControl: "3600",
            upsert: false,
            contentType: file.type || undefined,
          });

        if (uploadError) {
          throw new Error(
            "ファイルのアップロードに失敗しました：" + uploadError.message,
          );
        }

        uploadedPaths.push(path);
      }

      const updatedAttachmentPaths = [
        ...(question.answer_attachment_paths ?? []),
        ...uploadedPaths,
      ];
      const answeredAt = new Date().toISOString();

      const { error } = await supabase
        .from("questions")
        .update({
          answer,
          status: "answered",
          answered_at: answeredAt,
          answer_attachment_paths: updatedAttachmentPaths,
        })
        .eq("id", id);

      if (error) {
        throw new Error("回答の保存に失敗しました：" + error.message);
      }

      setQuestions((current) =>
        sortQuestions(
          current.map((item) =>
            item.id === id
              ? {
                  ...item,
                  answer,
                  status: "answered",
                  answered_at: answeredAt,
                  answer_attachment_paths: updatedAttachmentPaths,
                }
              : item,
          ),
        ),
      );

      setAnswerInputs((current) => ({
        ...current,
        [id]: "",
      }));

      setAnswerFiles((current) => ({
        ...current,
        [id]: [],
      }));

      setEditingIds((current) =>
        current.filter((editingId) => editingId !== id),
      );

      if (question.is_published) {
        const sent = await sendAnswerNotification(id);

        if (sent === null) {
          alert("回答は保存しましたが、通知の送信に失敗しました。");
        } else if (sent > 0) {
          alert("回答を保存し、質問した人に通知しました。");
        } else {
          alert("回答を保存しました。");
        }
      } else {
        alert("回答を保存しました。公開すると質問した人に通知されます。");
      }
    } catch (error) {
      if (uploadedPaths.length > 0) {
        await supabase.storage.from("attachments").remove(uploadedPaths);
      }

      alert(
        error instanceof Error
          ? error.message
          : "予期しないエラーが発生しました。",
      );
    } finally {
      setSavingIds((current) =>
        current.filter((savingId) => savingId !== id),
      );
    }
  }

  async function deleteQuestion(questionId: string) {
    const question = questions.find((item) => item.id === questionId);
    if (!question) {
      alert("質問が見つかりません。");
      return;
    }
    if (savingIds.includes(questionId) || deletingIds.includes(questionId)) return;

    const confirmed = window.confirm(
      "この質問と回答、添付ファイルを削除します。この操作は元に戻せません。削除してよろしいですか？",
    );
    if (!confirmed) return;

    setDeletingIds((current) => [...current, questionId]);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error("ログイン状態を確認できません。もう一度ログインしてください。");
      }

      const response = await fetch("/api/teacher/questions/delete", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ questionId }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(result?.error ?? "質問を削除できませんでした。");
      }

      setQuestions((current) => current.filter((item) => item.id !== questionId));
      setAnswerInputs((current) => {
        const next = { ...current };
        delete next[questionId];
        return next;
      });
      setAnswerFiles((current) => {
        const next = { ...current };
        delete next[questionId];
        return next;
      });
      setEditingIds((current) => current.filter((id) => id !== questionId));
      setMessage("質問を削除しました。");
    } catch (error) {
      alert(error instanceof Error ? error.message : "質問の削除中にエラーが発生しました。");
    } finally {
      setDeletingIds((current) => current.filter((id) => id !== questionId));
    }
  }
  async function togglePublish(id: string, currentStatus: boolean) {
    const nextPublished = !currentStatus;
    const question = questions.find((item) => item.id === id);

    const { error } = await supabase
      .from("questions")
      .update({ is_published: nextPublished })
      .eq("id", id);

    if (error) {
      alert("公開状態の変更に失敗しました：" + error.message);
      return;
    }

    setQuestions((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, is_published: nextPublished }
          : item,
      ),
    );

    if (nextPublished && question?.answer) {
      const sent = await sendAnswerNotification(id);

      if (sent === null) {
        alert("回答は公開しましたが、通知の送信に失敗しました。");
      } else if (sent > 0) {
        alert("回答を公開し、質問した人に通知しました。");
      } else {
        alert("回答を公開しました。通知先は登録されていませんでした。");
      }
    } else if (nextPublished) {
      alert("回答を公開しました！");
    } else {
      alert("回答を非公開にしました！");
    }
  }

  async function openAttachment(path: string) {
    const { data, error } = await supabase.storage
      .from("attachments")
      .createSignedUrl(path, 60);

    if (error) {
      alert("ファイルを開けませんでした：" + error.message);
      return;
    }

    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function handleLogout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      alert("ログアウトに失敗しました：" + error.message);
      return;
    }

    router.replace("/login");
    router.refresh();
  }

  const filteredQuestions = questions.filter((question) => {
    if (filter === "waiting") return !question.answer;
    if (filter === "answered") return Boolean(question.answer);
    return true;
  });

  const unansweredCount = questions.filter(
    (question) => !question.answer,
  ).length;
  const answeredCount = questions.filter(
    (question) => Boolean(question.answer),
  ).length;

  if (loading) {
    return (
      <main className="p-8 text-center">
        ログイン状態を確認しています...
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-800">
      <header className="bg-blue-900 px-6 py-7 text-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <div>
            <p className="text-sm text-blue-200">STUDY SUPPORT</p>
            <h1 className="mt-1 text-3xl font-bold">先生用ページ</h1>
            <p className="mt-2 text-sm text-blue-100">
              質問の確認・回答ができます。
            </p>
          </div>

          <button
            onClick={handleLogout}
            className="rounded-lg bg-white px-4 py-2 font-bold text-blue-900"
          >
            ログアウト
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-5 py-8">
        <p className="mb-5 text-sm text-slate-500">
          ログイン権限：
          {role === "admin" ? "管理者" : "先生"}
        </p>

        <section className="mb-6 rounded-xl bg-blue-50 p-4">
          <p className="mb-2 font-bold text-blue-900">新しい質問の通知</p>
          <p className="mb-3 text-sm text-blue-800">
            この端末で通知を許可すると、新しい質問が届いたときにお知らせします。
          </p>
          <button
            type="button"
            onClick={() => void enableTeacherNotifications()}
            disabled={enablingTeacherPush}
            className="rounded-lg bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50"
          >
            {enablingTeacherPush ? "設定中..." : "新しい質問の通知を有効にする"}
          </button>
          {teacherPushMessage && (
            <p className="mt-3 text-sm text-blue-900">{teacherPushMessage}</p>
          )}
        </section>

        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">質問一覧</h2>
          <button
            type="button"
            onClick={() => void refreshQuestions()}
            disabled={refreshing}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-bold text-slate-700 disabled:opacity-50"
          >
            {refreshing ? "更新中..." : "更新"}
          </button>
        </div>

        {message && <p className="mb-4 text-red-600">{message}</p>}

        <div className="mb-6 grid grid-cols-3 gap-2">
          <button
            onClick={() => setFilter("all")}
            className={`rounded-lg py-3 text-sm font-bold ${
              filter === "all"
                ? "bg-blue-700 text-white"
                : "border border-slate-300 bg-white text-slate-600"
            }`}
          >
            すべて
            <span className="mt-1 block text-xs">{questions.length}件</span>
          </button>

          <button
            onClick={() => setFilter("waiting")}
            className={`rounded-lg py-3 text-sm font-bold ${
              filter === "waiting"
                ? "bg-orange-600 text-white"
                : "border border-slate-300 bg-white text-slate-600"
            }`}
          >
            未回答
            <span className="mt-1 block text-xs">
              {unansweredCount}件
            </span>
          </button>

          <button
            onClick={() => setFilter("answered")}
            className={`rounded-lg py-3 text-sm font-bold ${
              filter === "answered"
                ? "bg-green-700 text-white"
                : "border border-slate-300 bg-white text-slate-600"
            }`}
          >
            回答済み
            <span className="mt-1 block text-xs">{answeredCount}件</span>
          </button>
        </div>

        {filteredQuestions.length === 0 ? (
          <div className="rounded-xl bg-white p-8 text-center text-slate-500">
            {filter === "waiting"
              ? "未回答の質問はありません。"
              : filter === "answered"
                ? "回答済みの質問はありません。"
                : "質問はまだありません。"}
          </div>
        ) : (
          <div className="space-y-5">
            {filteredQuestions.map((question) => {
              const isEditing = editingIds.includes(question.id);
              const isSaving = savingIds.includes(question.id);
              const selectedFiles = answerFiles[question.id] ?? [];

              return (
                <article
                  key={question.id}
                  className="rounded-xl bg-white p-5 shadow-sm"
                >
                  <span className="rounded-full bg-blue-100 px-3 py-1 text-sm font-bold text-blue-800">
                    {question.subject}
                  </span>

                  <p className="my-4 whitespace-pre-wrap">
                    {question.content}
                  </p>

                  {question.attachment_paths.length > 0 && (
                    <div className="mb-4 rounded-lg bg-blue-50 p-4">
                      <p className="mb-3 font-bold text-blue-900">
                        質問の添付ファイル
                      </p>

                      <div className="space-y-2">
                        {question.attachment_paths.map((path, index) => {
                          const fileName =
                            path.split("/").pop() ?? "添付ファイル";

                          return (
                            <div
                              key={path}
                              className="flex items-center justify-between gap-3"
                            >
                              <span className="break-all text-sm text-slate-700">
                                ファイル {index + 1}：{fileName}
                              </span>

                              <button
                                onClick={() => void openAttachment(path)}
                                className="shrink-0 rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white"
                              >
                                開く
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <p className="mb-4 text-xs text-slate-400">
                    {new Date(question.created_at).toLocaleString("ja-JP")}
                  </p>

                  {question.answered_at && (
                    <p className="mb-4 text-xs text-slate-400">
                      回答日時：
                      {new Date(question.answered_at).toLocaleString("ja-JP")}
                    </p>
                  )}

                  {question.answer && !isEditing && (
                    <div className="mb-4 rounded-lg bg-green-50 p-3">
                      <p className="font-bold text-green-800">回答済み</p>

                      <p className="mt-2 whitespace-pre-wrap">
                        {question.answer}
                      </p>

                      {question.answer_attachment_paths.length > 0 && (
                        <div className="mt-3 rounded-lg bg-white p-3">
                          <p className="mb-2 font-bold text-green-800">
                            回答の添付ファイル
                          </p>

                          <div className="space-y-2">
                            {question.answer_attachment_paths.map((path) => {
                              const fileName =
                                path.split("/").pop() ?? "添付ファイル";

                              return (
                                <div
                                  key={path}
                                  className="flex items-center justify-between gap-3"
                                >
                                  <span className="break-all text-sm">
                                    {fileName}
                                  </span>

                  <button
                                    onClick={() => void openAttachment(path)}
                                    className="shrink-0 rounded-lg bg-green-700 px-4 py-2 text-sm font-bold text-white"
                                  >
                                    開く
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <button
                        onClick={() => startEditing(question)}
                        className="mt-3 w-full rounded-lg border border-green-700 py-2 font-bold text-green-800 hover:bg-green-100"
                      >
                        回答を編集する
                      </button>
                    </div>
                  )}

                  {(!question.answer || isEditing) && (
                    <>
                      <textarea
                        value={answerInputs[question.id] ?? ""}
                        onChange={(event) =>
                          setAnswerInputs((current) => ({
                            ...current,
                            [question.id]: event.target.value,
                          }))
                        }
                        placeholder="ここに回答を入力してください。"
                        rows={4}
                        className="mb-3 w-full rounded-lg border border-slate-300 p-3"
                      />

                      <div className="mb-3 rounded-lg border border-dashed border-blue-400 bg-blue-50 p-4">
                        <p className="mb-2 font-bold text-blue-900">
                          回答にファイルを添付
                        </p>

                        <input
                          type="file"
                          accept={ALLOWED_FILE_TYPES}
                          multiple
                          onChange={(event) => {
                            handleFileChange(question.id, event.target.files);
                            event.target.value = "";
                          }}
                          className="block w-full text-sm"
                        />

                        <p className="mt-2 text-xs text-slate-500">
                          対応形式：PowerPoint、PDF、Word、Excel、画像
                        </p>

                        {selectedFiles.length > 0 && (
                          <div className="mt-3 space-y-2">
                            <p className="text-sm font-bold text-blue-900">
                              選択中のファイル
                            </p>

                            {selectedFiles.map((file, index) => (
                              <div
                                key={`${file.name}-${index}`}
                                className="flex items-center justify-between gap-2 rounded bg-white p-2"
                              >
                                <span className="break-all text-sm">
                                  {file.name}
                                </span>

                                <button
                                  type="button"
                                  onClick={() =>
                                    removeSelectedFile(question.id, index)
                                  }
                                  className="shrink-0 text-sm font-bold text-red-600"
                                >
                                  削除
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() => void submitAnswer(question.id)}
                        disabled={isSaving}
                        className="w-full rounded-lg bg-blue-700 py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isSaving
                          ? "保存中..."
                          : isEditing
                            ? "変更を保存する"
                            : "回答を保存する"}
                      </button>

                      {isEditing && (
                        <button
                          onClick={() => cancelEditing(question.id)}
                          disabled={isSaving}
                          className="mt-2 w-full rounded-lg border border-slate-300 py-3 font-bold text-slate-600"
                        >
                          編集をキャンセル
                        </button>
                      )}
                    </>
                  )}

                  {question.answer && (
                    <div className="mt-3">
                      <p className="mb-2 text-sm font-bold">
                        公開状態：
                        {question.is_published ? "公開中" : "非公開"}
                      </p>

                      <button
                        onClick={() =>
                          void togglePublish(
                            question.id,
                            question.is_published,
                          )
                        }
                        className={`w-full rounded-lg py-3 font-bold text-white ${
                          question.is_published
                            ? "bg-gray-600"
                            : "bg-green-700"
                        }`}
                      >
                        {question.is_published ? "非公開にする" : "公開する"}
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => void deleteQuestion(question.id)}
                    disabled={isSaving || deletingIds.includes(question.id)}
                    className="mt-4 w-full rounded-lg border border-red-300 py-3 font-bold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {deletingIds.includes(question.id) ? "削除中..." : "質問を削除する"}
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
