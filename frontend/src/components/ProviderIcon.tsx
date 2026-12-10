import type { Account } from "../types";

export function EmailBuddyMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="28" height="28" rx="7" fill="#1E5643" />
      <path
        d="M6.5 9.75C6.5 8.7835 7.2835 8 8.25 8H19.75C20.7165 8 21.5 8.7835 21.5 9.75V18.25C21.5 19.2165 20.7165 20 19.75 20H8.25C7.2835 20 6.5 19.2165 6.5 18.25V9.75Z"
        stroke="#FCFBF9"
        strokeWidth="1.6"
      />
      <path
        d="M7.5 9.5L14 14.5L20.5 9.5"
        stroke="#FCFBF9"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function MailboxIcon({
  account,
  className = "h-4 w-4 shrink-0",
}: {
  account: Pick<Account, "email" | "imap_host" | "provider_type">;
  className?: string;
}) {
  const email = (account.email || "").toLowerCase();
  const host = (account.imap_host || "").toLowerCase();
  const isGmail =
    account.provider_type === "gmail_oauth" ||
    email.endsWith("@gmail.com") ||
    host.includes("gmail");

  if (isGmail) {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
        <rect x="2" y="3.5" width="16" height="13" rx="2.5" fill="#FFFFFF" stroke="#E7E5E4" />
        <path
          d="M4.2 14.5V7.2L10 11.4L15.8 7.2V14.5"
          stroke="#EA4335"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M4.2 7.2V14.5"
          stroke="#4285F4"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M15.8 7.2V14.5"
          stroke="#34A853"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (email.endsWith("@qq.com") || host === "imap.qq.com") {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
        <rect x="2" y="3.5" width="16" height="13" rx="2.5" fill="#EFF6FF" stroke="#BFDBFE" />
        <path
          d="M3.5 6.2L10 10.8L16.5 6.2"
          stroke="#1D6FE2"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="15" cy="13.5" r="1.5" fill="#F59E0B" />
      </svg>
    );
  }

  if (email.endsWith(".edu.cn") || email.endsWith(".edu")) {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
        <rect x="2" y="3.5" width="16" height="13" rx="2.5" fill="#ECF5F1" stroke="#BFE0D2" />
        <path
          d="M10 6.5L15 9L10 11.5L5 9L10 6.5Z"
          stroke="#1E5643"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M7 10.3V12.8C7 13.3 8.3 14 10 14C11.7 14 13 13.3 13 12.8V10.3"
          stroke="#1E5643"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (email.endsWith("@163.com") || email.endsWith("@126.com") || host.includes("163.com")) {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
        <rect x="2" y="3.5" width="16" height="13" rx="2.5" fill="#FEF2F2" stroke="#FECACA" />
        <path
          d="M4 6.5L10 11L16 6.5"
          stroke="#DC2626"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (host.includes("exmail.qq.com")) {
    return (
      <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
        <rect x="2" y="3.5" width="16" height="13" rx="2.5" fill="#EEF5F9" stroke="#C5DCE9" />
        <path
          d="M4 6.5L10 11L16 6.5"
          stroke="#2563EB"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <rect x="2" y="3.5" width="16" height="13" rx="2.5" fill="#F5F3EE" stroke="#D6D3D1" />
      <path
        d="M4 6.5L10 11L16 6.5"
        stroke="#57534E"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
