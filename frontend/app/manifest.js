// Web app manifest: lets the dashboard be installed on a phone or desktop ("Add to home screen").
export default function manifest() {
  return {
    name: "PulseSync — Clinic Follow-up Dashboard",
    short_name: "PulseSync",
    description: "Appointment and patient follow-up dashboard",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f5f7f5",
    theme_color: "#2f6f62",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
