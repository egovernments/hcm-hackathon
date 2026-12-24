/** Where the keyboard goes when a window closes: back to what opened it, or to the chat when that is gone. */
export const focusTarget = (opener, page) =>
  opener && opener !== page.body && opener.isConnected ? opener : page.querySelector("#chat-message, .ra-launcher");
