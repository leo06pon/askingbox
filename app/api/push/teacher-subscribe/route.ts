import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

type PushSubscriptionBody = {
  endpoint?: unknown;
  keys?: { p256dh?: unknown; auth?: unknown };
};

export async function POST(request: Request) {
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
      return NextResponse.json({ error: "先生のみ通知を登録できます。" }, { status: 403 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "送信内容が正しくありません。" }, { status: 400 });
    }

    const subscription =
      typeof body === "object" && body !== null && "subscription" in body
        ? (body as { subscription?: PushSubscriptionBody }).subscription
        : undefined;
    if (
      typeof subscription?.endpoint !== "string" ||
      !subscription.endpoint.startsWith("https://") ||
      typeof subscription.keys?.p256dh !== "string" ||
      typeof subscription.keys.auth !== "string"
    ) {
      return NextResponse.json({ error: "通知情報が不足しています。" }, { status: 400 });
    }

    const { error } = await supabaseAdmin
      .from("teacher_push_subscriptions")
      .upsert(
        {
          user_id: userData.user.id,
          endpoint: subscription.endpoint,
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
        { onConflict: "user_id,endpoint" },
      );

    if (error) {
      console.error("先生の通知登録に失敗しました。", error);
      return NextResponse.json({ error: "通知を登録できませんでした。" }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("先生の通知登録中にエラーが発生しました。", error);
    return NextResponse.json({ error: "通知登録中にエラーが発生しました。" }, { status: 500 });
  }
}
