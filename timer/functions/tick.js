// Runs every 15 minutes and rings the phones that have a reminder due.
import { ring, store } from "../lib/push.js";
import { dueSlot } from "../lib/when.js";

export default async () => {
  const box = store();
  const { blobs } = await box.list({ prefix: "phone/" });
  for (const { key } of blobs) {
    const id = key.slice("phone/".length);
    const phone = await box.get(key, { type: "json" });
    const slot = phone && dueSlot(phone, Date.now());
    if (!slot || slot <= ((await box.get("last/" + id)) || "")) continue;
    const status = await ring(phone.endpoint);
    if (status === 404 || status === 410) {
      await box.delete(key); // reminders were turned off or the app was removed
      await box.delete("last/" + id);
    } else if (status >= 200 && status < 300) {
      await box.set("last/" + id, slot);
    } else {
      console.log("Ring failed with", status, "for", slot); // tried again in 15 minutes
    }
  }
};

export const config = { schedule: "*/15 * * * *" };
