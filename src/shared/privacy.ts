const SENSITIVE_HOSTS = ["bank", "paypal.com", "stripe.com", "wise.com", "revolut.com"];

export function isSensitiveSite(hostname: string): boolean {
  return SENSITIVE_HOSTS.some((part) => hostname.toLowerCase().includes(part));
}

export function isSensitiveInput(element: Element): boolean {
  if (!(element instanceof HTMLInputElement)) return false;
  return ["password", "email", "tel", "number", "credit-card", "one-time-code"].includes(element.type) ||
    element.autocomplete.includes("cc-") || element.autocomplete.includes("one-time-code");
}
