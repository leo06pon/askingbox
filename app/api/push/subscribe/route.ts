
import { NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const { subscription, questionId, token } = body;

    // 質問IDと本人確認トークンを確認
    if (
      typeof questionId !== "string" ||
      typeof token !== "string" ||
      !/^[0-9a-f]{64}$/i.test(token)
    ) {
      return NextResponse.json(
        { error: "質問IDまたは本人確認情報が不正です。" },
        { status: 400 }
      );
    }

    // 通知先情報を確認
    if (
      typeof subscription?.endpoint !== "string" ||
      !subscription.endpoint.startsWith("https://") ||
      typeof subscription?.keys?.p256dh !== "string" ||
      typeof subscription?.keys?.auth !== "string"
    ) {
      return NextResponse.json(
        { error: "通知情報が不足しています。" },
        { status: 400 }
      );
    }

    // トークンをハッシュ化
    const tokenHash = createHash("sha256")
      .update(token)
      .digest("hex");

    // 質問に保存されたハッシュと照合
    const { data: question, error: questionError } =
      await supabaseAdmin
        .from("questions")
        .select("id, notification_token_hash")
        .eq("id", questionId)
        .maybeSingle();

    if (questionError) {
        console.error("質問データの取得エラー:", questionError);

        return NextResponse.json(
            { error: "質問データの取得に失敗しました。" },
            { status: 500 }
        );
        }

        if (!question) {
        console.error("質問が見つかりません。");

        return NextResponse.json(
            { error: "質問が見つかりません。" },
            { status: 404 }
        );
        }

        console.log("本人確認デバッグ:", {
        questionId,
        questionExists: Boolean(question),
        savedHashExists: Boolean(question?.notification_token_hash),
        receivedTokenExists: Boolean(token),
        hashLength: tokenHash.length,
        savedHashLength: question?.notification_token_hash?.length,
        hashesMatch: question?.notification_token_hash === tokenHash,
        });

        if (question.notification_token_hash !== tokenHash) {
        console.error("本人確認トークンが一致しません。", {
            savedHashExists: Boolean(question.notification_token_hash),
        });

        return NextResponse.json(
            { error: "本人確認に失敗しました。" },
            { status: 403 }
        );
        }

    // 通知先を登録
    const { error } = await supabaseAdmin
      .from("push_subscriptions")
      .insert({
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        recipient_type: "student",
        question_id: questionId,
      });

    if (error) {
      console.error("通知登録エラー:", error);

      return NextResponse.json(
        { error: "通知の登録に失敗しました。" },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("通知登録エラー:", error);

    return NextResponse.json(
      { error: "通知登録中にエラーが発生しました。" },
      { status: 500 }
    );
  }
}
