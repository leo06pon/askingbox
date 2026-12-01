import { NextResponse } from "next/server";
import * as webPush from "web-push";
import { supabaseAdmin } from "@/lib/supabase-admin";


export async function POST(request: Request) {
  try {
    // ログイン中の先生か確認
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
        console.error("先生の確認に失敗しました：", teacherError);
        return NextResponse.json({ error: "先生の確認に失敗しました。" }, { status: 500 });
    }

    if (!teacher) {
      return NextResponse.json({ error: "先生のみ実行できます。" }, { status: 403 });
    }

    const body = await request.json();
    const questionId = body?.questionId;

    if (typeof questionId !== "string" || questionId.length > 100) {
      return NextResponse.json({ error: "質問IDが不正です。" }, { status: 400 });
    }

    const { data: question, error: questionError } = await supabaseAdmin
      .from("questions")
      .select("id, answer, status, is_published")
      .eq("id", questionId)
      .maybeSingle();

    if (questionError) {
      return NextResponse.json({ error: "質問の確認に失敗しました。" }, { status: 500 });
    }

    if (!question) {
      return NextResponse.json({ error: "質問が見つかりません。" }, { status: 404 });
    }

    // 回答が公開されてから通知する
    if (question.status !== "answered" || !question.answer || !question.is_published) {
      return NextResponse.json({ success: true, sent: 0 });
    }

    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT;

    if (!publicKey || !privateKey || !subject) {
      return NextResponse.json(
        { error: "通知用の環境設定が不足しています。" },
        { status: 500 },
      );
    }

    const { data: subscriptions, error: subscriptionsError } =
      await supabaseAdmin
        .from("push_subscriptions")
        .select("endpoint, p256dh, auth")
        .eq("question_id", questionId)
        .eq("recipient_type", "student");

    if (subscriptionsError) {
      return NextResponse.json({ error: "通知先の取得に失敗しました。" }, { status: 500 });
    }

    let sent = 0;

    for (const item of subscriptions ?? []) {
      try {
        await webPush.sendNotification(
          {
            endpoint: item.endpoint,
            keys: {
              p256dh: item.p256dh,
              auth: item.auth,
            },
          },
          JSON.stringify({
            title: "質問箱",
            body: "先生から回答が届きました。",
            url: "/",
          }),
          {
            TTL: 60 * 60,
            vapidDetails: { subject, publicKey, privateKey },
          },
        );

        sent++;

        await supabaseAdmin
          .from("push_subscriptions")
          .delete()
          .eq("question_id", questionId)
          .eq("endpoint", item.endpoint);
      } catch (pushError) {
        const statusCode = (pushError as { statusCode?: number }).statusCode;

        // 使えなくなった通知先を整理する
        if (statusCode === 404 || statusCode === 410) {
          await supabaseAdmin
            .from("push_subscriptions")
            .delete()
            .eq("question_id", questionId)
            .eq("endpoint", item.endpoint);
        } else {
          console.error("通知の送信に失敗しました。", pushError);
        }
      }
    }

    return NextResponse.json({ success: true, sent });
  } catch (error) {
    console.error("通知APIエラー:", error);
    return NextResponse.json({ error: "通知の送信中にエラーが発生しました。" }, { status: 500 });
  }
}