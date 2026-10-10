export function presetLabel(preset: string) {
  return preset.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
