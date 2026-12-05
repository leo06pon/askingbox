import { NextResponse } from "next/server";
import * as webPush from "web-push";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  try {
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
      .select("id, teacher_notified_at")
      .eq("id", questionId)
      .maybeSingle();

    if (questionError) {
      console.error("質問の確認に失敗しました。", questionError);
      return NextResponse.json({ error: "質問を確認できませんでした。" }, { status: 500 });
    }
    if (!question) {
      return NextResponse.json({ error: "質問が見つかりません。" }, { status: 404 });
    }
    if (question.teacher_notified_at) {
      return NextResponse.json({ success: true, sent: 0, configured: true, alreadyNotified: true });
    }

    const { data: subscriptions, error: subscriptionsError } = await supabaseAdmin
      .from("teacher_push_subscriptions")
      .select("user_id, endpoint, p256dh, auth");

    if (subscriptionsError) {
      console.error("先生の通知先を取得できませんでした。", subscriptionsError);
      return NextResponse.json({ error: "通知先を取得できませんでした。" }, { status: 500 });
    }
    if (!subscriptions?.length) {
      return NextResponse.json({ success: true, sent: 0, configured: false });
    }

    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT;
    if (!publicKey || !privateKey || !subject) {
      return NextResponse.json({ error: "通知用の環境設定が不足しています。" }, { status: 500 });
    }

    // 同じ質問で通知を二重に送らないよう、1回だけ送信権を取得します。
    const { data: claimedQuestion, error: claimError } = await supabaseAdmin
      .from("questions")
      .update({ teacher_notified_at: new Date().toISOString() })
      .eq("id", questionId)
      .is("teacher_notified_at", null)
      .select("id")
      .maybeSingle();

    if (claimError) {
      console.error("通知状態を保存できませんでした。", claimError);
      return NextResponse.json({ error: "通知状態を保存できませんでした。" }, { status: 500 });
    }
    if (!claimedQuestion) {
      return NextResponse.json({ success: true, sent: 0, configured: true, alreadyNotified: true });
    }

    let sent = 0;
    for (const item of subscriptions) {
      try {
        await webPush.sendNotification(
          { endpoint: item.endpoint, keys: { p256dh: item.p256dh, auth: item.auth } },
          JSON.stringify({
            title: "質問箱",
            body: "新しい質問が届きました。",
            url: "/teacher",
          }),
          { TTL: 60 * 60, vapidDetails: { subject, publicKey, privateKey } },
        );
        sent += 1;
      } catch (pushError) {
        const statusCode = (pushError as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await supabaseAdmin
            .from("teacher_push_subscriptions")
            .delete()
            .eq("user_id", item.user_id)
            .eq("endpoint", item.endpoint);
        } else {
          console.error("先生への通知送信に失敗しました。", pushError);
        }
      }
    }

    if (sent === 0) {
      await supabaseAdmin
        .from("questions")
        .update({ teacher_notified_at: null })
        .eq("id", questionId);
    }

    return NextResponse.json({ success: true, sent, configured: true });
  } catch (error) {
    console.error("先生への通知処理でエラーが発生しました。", error);
    return NextResponse.json({ error: "先生への通知に失敗しました。" }, { status: 500 });
  }
}
