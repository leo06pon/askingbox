
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError("ログインに失敗しました。メールアドレスとパスワードを確認してください。");
      setLoading(false);
      return;
    }

    router.push("/teacher");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-5">
      <section className="w-full max-w-md rounded-2xl bg-white p-8 shadow-sm">
        <h1 className="mb-2 text-2xl font-bold text-slate-800">
          先生用ログイン
        </h1>

        <p className="mb-7 text-sm text-slate-500">
          登録された先生のアカウントでログインしてください。
        </p>

        <form onSubmit={handleLogin}>
          <label className="mb-2 block font-semibold">
            メールアドレス
          </label>

          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mb-5 w-full rounded-lg border border-slate-300 p-3"
            placeholder="メールアドレス"
          />

          <label className="mb-2 block font-semibold">
            パスワード
          </label>

          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mb-5 w-full rounded-lg border border-slate-300 p-3"
            placeholder="パスワード"
          />

          {error && (
            <p className="mb-4 text-sm text-red-600">{error}</p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-blue-700 py-4 font-bold text-white disabled:opacity-50"
          >
            {loading ? "ログイン中..." : "ログイン"}
          </button>
        </form>

        {/* 生徒用ページに戻るボタン */}
        <button
          type="button"
          onClick={() => router.push("/")}
          className="mt-4 w-full rounded-xl border border-slate-300 py-3 font-bold text-slate-700 transition hover:bg-slate-100"
        >
          ← 生徒用ページに戻る
        </button>
      </section>
    </main>
  );
}
