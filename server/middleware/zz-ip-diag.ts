// TEMPORARY diagnostic (fix/reed-per-ip-cap pre-flight): does a Vercel ISR render of /salary/**
// receive the visitor's IP header? Logs presence only, never the value. Removed before merge.
export default defineEventHandler((event) => {
  const path = getRequestURL(event).pathname;
  if (!path.startsWith('/salary/')) {
    return;
  }
  const has = (name: string): boolean => Boolean(getRequestHeader(event, name));
  console.log(
    `[ip-diag] path=${path} xvff=${has('x-vercel-forwarded-for')} xff=${has('x-forwarded-for')} xrealip=${has('x-real-ip')} ua=${has('user-agent')} cookie=${has('cookie')}`
  );
});
