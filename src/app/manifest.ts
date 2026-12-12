import type { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";

/** Lets phones and computers install the ERP as an app (home-screen icon, own window, no browser bar). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: siteConfig.name,
    short_name: "Fyntric ERP",
    description: siteConfig.description,
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f3f6fb",
    theme_color: "#f3f6fb",
    // The installed app appears in the phone's share sheet (Android): files shared to it (e.g. a PDF from
    // WhatsApp) are kept by the service worker and opened on /projects/shared to save into a project.
    share_target: {
      action: "/share-target",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [
          {
            name: "files",
            accept: ["application/pdf", "image/*", "video/*", "audio/*", "text/*", ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".csv", ".zip", ".txt", "application/*"],
          },
        ],
      },
    },
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
