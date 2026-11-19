"use client";
import { useState } from "react";
export function LoginForm({ error }: { error?: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <form method="post" action="/api/session/login">
      <label>
        회사 이메일
        <input
          name="email"
          type="email"
          autoComplete="username"
          required
          maxLength={254}
        />
      </label>
      <label>
        비밀번호
        <input
          name="password"
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          required
          maxLength={128}
        />
      </label>
      <label><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />비밀번호 표시</label>
      {error && <p role="alert">{error}</p>}
      <button type="submit">로그인</button>
    </form>
  );
}
export function LogoutButton() {
  return (
    <form method="post" action="/api/session/logout">
      <button type="submit">로그아웃</button>
    </form>
  );
}
export function PasswordForm({ error }: { error?: string }) {
  const [visible, setVisible] = useState(false);
  const [password, setPassword] = useState(""), [confirm, setConfirm] = useState("");
  const mismatch = !!confirm && confirm !== password;
  return (
    <>
      <form method="post" action="/api/session/password">
        <label>
          현재 비밀번호
          <input
            name="currentPassword"
            type={visible ? "text" : "password"}
            autoComplete="current-password"
            required
            maxLength={128}
          />
        </label>
        <label>
          새 비밀번호 (12~128자)
          <input
            name="newPassword" value={password} onChange={e => setPassword(e.target.value)}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
          />
        </label>
        <label>
          새 비밀번호 확인
          <input
            name="confirmPassword" value={confirm} onChange={e => setConfirm(e.target.value)} aria-invalid={mismatch} aria-describedby={mismatch ? "password-mismatch" : undefined}
            type={visible ? "text" : "password"}
            autoComplete="new-password"
            required
            minLength={12}
            maxLength={128}
          />
        </label>
        <label><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} />비밀번호 표시</label>
      {error && <p role="alert">{error}</p>}
        {mismatch && <p id="password-mismatch" role="status">새 비밀번호가 일치하지 않습니다.</p>}
        <button disabled={mismatch} type="submit">비밀번호 변경</button>
      </form>
      <LogoutButton />
    </>
  );
}
