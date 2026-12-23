export const MIN_PASSWORD = 8, MAX_PASSWORD = 200;
const COMMON = new Set("password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword admin123 administrator welcome1 welcome123 qwertyui qwerty12 qwerty123 qwertyuiop asdfghjkl zxcvbnm1 1q2w3e4r 1qaz2wsx abcd1234 abc12345 abcdefgh a1b2c3d4 iloveyou sunshine princess football baseball superman trustno1 letmein1 changeme changeme123 india123 india@123 test1234 calendar campaign health123 vaccine1 vaccination".split(" "));

/** Why a password will not do, in words for the person who chose it. Null when it is fine. */
export const passwordProblem = (password, { name = "", email = "" } = {}) => {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters for the password`;
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters for the password`;
  const plain = password.trim().toLowerCase(), bare = plain.replace(/\s+/g, "");
  const run = [...plain].every((c, i, all) => !i || Math.abs(c.charCodeAt(0) - all[i - 1].charCodeAt(0)) <= 1) || "12345678901234567890".includes(plain); // 12345678, aaaaaaaa
  if (run || COMMON.has(plain)) return "This password is too easy to guess. Choose another one";
  if (bare && [name.toLowerCase().replace(/\s+/g, ""), email.toLowerCase(), email.toLowerCase().split("@")[0]].includes(bare)) return "Do not use the organisation's name or email as the password";
  return null;
};
