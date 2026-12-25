// Restored copies share document IDs but receive distinct device IDs.
// Keep drafts and automation consent local to each profile.
let device = "unbound";
export function bindDevice(id: string) {
  device = id;
}
export const localKey = (key: string) => "adatom/v1/" + device + "/" + key;
