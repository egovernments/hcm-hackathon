/** What to say while the sharing service is still sending. It tries again by itself, so this is no failure, and nobody should send a second time.
 *  `wait`: its own sentence, such as "Still being sent." or "Waiting for data. ...". Null: it is over, one way or the other. */
export const going = (wait: string | null, sent = 0, of = 1) => (wait ? `${sent ? `Sent to ${sent} of ${of} so far. ` : ""}${wait} It is tried again by itself, so don't send it a second time. Look in the test inbox in a few minutes.` : null);
