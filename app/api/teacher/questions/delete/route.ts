import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function DELETE(request: Request) {
  try {
    const authorization = request.headers.get("authorization");
    const accessToken = authorization?.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length)
      : "";

    if (!accessToken) {
      return NextResponse.json({ error: "ログインが必要です。" }, { status: 401 });
    }

    const { data: userData, error: userError } =
      await supabaseAdmin.auth.getUser(accessToken);
    if (userError || !userData.user) {
      return NextResponse.json({ error: "ログインを確認できません。" }, { status: 401 });
    }

    const { data: teacher, error: teacherError } = await supabaseAdmin
      .from("teacher_roles")
      .select("user_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();
    if (teacherError) {
      console.error("先生の確認に失敗しました。", teacherError);
      return NextResponse.json({ error: "先生の確認に失敗しました。" }, { status: 500 });
    }
    if (!teacher) {
      return NextResponse.json({ error: "先生のみ質問を削除できます。" }, { status: 403 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "送信内容が正しくありません。" }, { status: 400 });
    }
    const questionId =
      typeof body === "object" && body !== null && "questionId" in body
        ? (body as { questionId?: unknown }).questionId
        : undefined;
    if (typeof questionId !== "string" || questionId.length === 0 || questionId.length > 100) {
      return NextResponse.json({ error: "質問IDが正しくありません。" }, { status: 400 });
    }

    const { data: question, error: questionError } = await supabaseAdmin
      .from("questions")
      .select("id, attachment_paths, answer_attachment_paths")
      .eq("id", questionId)
      .maybeSingle();
    if (questionError) {
      console.error("質問の確認に失敗しました。", questionError);
      return NextResponse.json({ error: "質問を確認できませんでした。" }, { status: 500 });
    }
    if (!question) {
      return NextResponse.json({ error: "質問が見つかりません。" }, { status: 404 });
    }

    const attachmentPaths = [
      ...(Array.isArray(question.attachment_paths) ? question.attachment_paths : []),
      ...(Array.isArray(question.answer_attachment_paths) ? question.answer_attachment_paths : []),
    ].filter((path): path is string => typeof path === "string" && path.length > 0);

    if (attachmentPaths.length > 0) {
      const { error: storageError } = await supabaseAdmin.storage
        .from("attachments")
        .remove(attachmentPaths);
      if (storageError) {
        console.error("添付ファイルの削除に失敗しました。", storageError);
        return NextResponse.json(
          { error: "添付ファイルを削除できませんでした。質問はまだ削除されていません。" },
          { status: 500 },
        );
      }
    }

    const { error: subscriptionsError } = await supabaseAdmin
      .from("push_subscriptions")
      .delete()
      .eq("question_id", questionId);
    if (subscriptionsError) {
      console.error("通知先の削除に失敗しました。", subscriptionsError);
      return NextResponse.json(
        { error: "通知先を削除できませんでした。質問はまだ削除されていません。" },
        { status: 500 },
      );
    }

    const { error: deleteError } = await supabaseAdmin
      .from("questions")
      .delete()
      .eq("id", questionId);
    if (deleteError) {
      console.error("質問の削除に失敗しました。", deleteError);
      return NextResponse.json({ error: "質問を削除できませんでした。" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("質問削除APIエラー:", error);
    return NextResponse.json(
      { error: "質問の削除中にエラーが発生しました。" },
      { status: 500 },
    );
  }
}