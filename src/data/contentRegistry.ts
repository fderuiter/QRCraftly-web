import { getSanitizedPath } from "../utils/metadataEngine";
import { getPublicDomain } from "@/packages/core/site";
import { landingPageMeta } from "./landingPageMeta";
import type { RepositorySourceLink } from "./repository";

export const SchemaType = {
  SoftwareApplication: "SoftwareApplication",
  WebApplication: "WebApplication",
  AboutPage: "AboutPage",
  FAQPage: "FAQPage",
  HowTo: "HowTo",
} as const;
export type SchemaType = (typeof SchemaType)[keyof typeof SchemaType];

export const SchemaCategory = {
  UtilitiesApplication: "UtilitiesApplication",
  BusinessApplication: "BusinessApplication",
  SocialNetworkingApplication: "SocialNetworkingApplication",
  TravelApplication: "TravelApplication",
  DeveloperApplication: "DeveloperApplication",
} as const;
export type SchemaCategory = (typeof SchemaCategory)[keyof typeof SchemaCategory];

export const TargetPersona = {
  HealthcareLegal: "Healthcare & Legal",
  SecurityConsciousEnterprise: "Security-Conscious Enterprise",
} as const;
export type TargetPersona = (typeof TargetPersona)[keyof typeof TargetPersona];

export const StrategicValueCategory = {
  ZeroTransitPrivacySovereignty: "Zero-Transit Privacy Sovereignty",
  AsynchronousWebWorkerDiagnostics: "Asynchronous Web Worker Diagnostics",
} as const;
export type StrategicValueCategory = (typeof StrategicValueCategory)[keyof typeof StrategicValueCategory];

export interface ToolContent {
  id: string;
  name: string;
  url: string;
  description: string;
  seoTitle?: string;
  /** Visible H1 on generator pages; falls back to the page's own title. */
  heading?: string;
  /** Opening paragraph shown above the how-to steps. */
  intro?: string;
  /** Optional open-source attribution link to a canonical repository crate or package. */
  sourceAttribution?: RepositorySourceLink;
  image: string;
  imageAlt: string;
  ogImage?: string;
  ogImageAlt?: string;
  features: string[];
  schemaType: SchemaType | SchemaType[];
  schemaCategory: SchemaCategory;
  personas: TargetPersona[];
  valueProposition: StrategicValueCategory;
}

export interface AuxiliaryContent {
  id: string;
  name: string;
  seoTitle: string;
  description: string;
  image: string;
  imageAlt: string;
  ogImage?: string;
  ogImageAlt?: string;
  personas: TargetPersona[];
  valueProposition: StrategicValueCategory;
}

/**
 * Builds the registry entry of a landing page from its copy (#1035, #1036, #1037). The page's
 * share image, address and schema.org type come from here, so each page needs one copy block.
 */
function landingEntry(id: string, overrides: Required<Pick<ToolContent, "sourceAttribution">>): ToolContent {
  const copy = landingPageMeta[id];
  return {
    id,
    name: copy.name,
    url: getPublicDomain() + "/" + id,
    description: copy.description,
    seoTitle: copy.seoTitle,
    heading: copy.heading,
    image: `/og/${id}.png`,
    imageAlt: copy.imageAlt,
    features: copy.features,
    schemaType: [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    schemaCategory: SchemaCategory.UtilitiesApplication,
    personas: [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    valueProposition: StrategicValueCategory.ZeroTransitPrivacySovereignty,
    ...overrides,
  };
}

export const contentRegistry: Record<string, ToolContent> = {
  "about": {
    "id": "about",
    "name": "About QRCraftly",
    "url": getPublicDomain() + "/about",
    "description": "Why QRCraftly exists, how it makes QR codes in your browser, the no-ads pledge and every tool it offers.",
    "seoTitle": "About QRCraftly: Free, Private QR Codes",
    "image": "/og/about.png",
    "imageAlt": "About QRCraftly: Free, Private QR Codes",
    "features": [],
    "schemaType": SchemaType.AboutPage,
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "free-forever": {
    "id": "free-forever",
    "name": "The QRCraftly Pledge",
    "url": getPublicDomain() + "/free-forever",
    "description": "Free QR codes that never expire. No sign-up, no ads, nothing leaves your browser. QRCraftly will shut down before it ever becomes ad supported.",
    "seoTitle": "No Ads, No Tracking, Never Expires | QRCraftly",
    "image": "/og/free-forever.png",
    "imageAlt": "The QRCraftly Pledge: no ads, no tracking, free forever",
    "features": [
      "No Ads, Ever",
      "No Tracking or Analytics",
      "Entirely Client-Side",
      "Completely Free, No Sign-Up"
    ],
    "schemaType": SchemaType.AboutPage,
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "email-qr-code": {
    "id": "email-qr-code",
    "name": "Email QR Code Generator",
    "url": getPublicDomain() + "/email-qr-code",
    "description": "Make an email QR code in seconds. Scanning opens a ready-to-send message. Free forever, no ads, no sign-up, and your text stays in your browser.",
    "seoTitle": "Free Email QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Email QR Code Generator",
    "sourceAttribution": {
      label: "View email payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/email-qr-code.png",
    "imageAlt": "Preview of the Email QR Code Generator tool",
    "features": [
      "Opens a ready-to-send email",
      "Subject, message, CC and BCC",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "event-qr-code": {
    "id": "event-qr-code",
    "name": "Event QR Code Generator",
    "url": getPublicDomain() + "/event-qr-code",
    "description": "Make a calendar event QR code in seconds. Guests add it with one scan. Free forever, no ads, no sign-up, and your details stay in your browser.",
    "seoTitle": "Free Event QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Calendar Event QR Code Generator",
    "sourceAttribution": {
      label: "View event payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/event-qr-code.png",
    "imageAlt": "Preview of the Event QR Code Generator tool",
    "features": [
      "Adds the event to a calendar",
      "Time zones and calendar links",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "index": {
    "id": "index",
    "name": "QRCraftly",
    "url": getPublicDomain(),
    "description": "Make free QR codes that never expire. No sign-up, no ads, no tracking: every code is made in your browser. Add colors, logos and image mosaics.",
    "seoTitle": "Free QR Code Generator That Never Expires | QRCraftly",
    "heading": "Free QR Code Generator",
    "intro": "QRCraftly is open source and builds static QR codes locally in your browser with Rust and WebAssembly—no trial, account, watermark, or ads, and nothing reaches our servers.",
    "sourceAttribution": {
      label: "View source on GitHub",
      subpath: "crates/qr-encode",
    },
    "image": "/og/index.png",
    "imageAlt": "Preview of the QRCraftly Free QR Code Generator",
    "features": [
      "Links, Wi-Fi, contacts, events and more",
      "Colors, shapes, logos and image mosaics",
      "Scan check before you download",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "location-qr-code": {
    "id": "location-qr-code",
    "name": "Location QR Code Generator",
    "url": getPublicDomain() + "/location-qr-code",
    "description": "Make a location QR code in seconds. Scanning opens the place in a maps app. Free forever, no ads, no sign-up, and nothing is uploaded.",
    "seoTitle": "Free Location QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Location QR Code Generator",
    "sourceAttribution": {
      label: "View location payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/location-qr-code.png",
    "imageAlt": "Preview of the Location QR Code Generator tool",
    "features": [
      "Opens a place in a maps app",
      "Latitude and longitude",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "meeting-qr-code": {
    "id": "meeting-qr-code",
    "name": "Meeting QR Code Generator",
    "url": getPublicDomain() + "/meeting-qr-code",
    "description": "Make a meeting QR code in seconds. Zoom, Teams or Meet links open with a scan. Free forever, no ads, no sign-up, and your link stays in your browser.",
    "seoTitle": "Free Meeting QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Meeting QR Code Generator",
    "sourceAttribution": {
      label: "View meeting payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/meeting-qr-code.png",
    "imageAlt": "Preview of the Meeting QR Code Generator tool",
    "features": [
      "Opens your online meeting",
      "Zoom, Teams and Google Meet links",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "payment-qr-code": {
    "id": "payment-qr-code",
    "name": "Payment QR Code Generator",
    "url": getPublicDomain() + "/payment-qr-code",
    "description": "Make a payment QR code for crypto, SEPA transfers, UPI, PayPal, Venmo or Cash App. Free, no ads, no sign-up, and nothing leaves your browser.",
    "seoTitle": "Free Payment QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Payment QR Code Generator",
    "sourceAttribution": {
      label: "View payment payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/payment-qr-code.png",
    "imageAlt": "Preview of the Payment QR Code Generator tool",
    "features": [
      "Crypto payment requests",
      "SEPA bank transfers (EPC QR)",
      "UPI payments in India",
      "PayPal, Venmo and Cash App links",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.BusinessApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "phone-qr-code": {
    "id": "phone-qr-code",
    "name": "Phone QR Code Generator",
    "url": getPublicDomain() + "/phone-qr-code",
    "description": "Make a phone QR code in seconds. Scanning opens the dialer with your number ready. Free forever, no ads, no sign-up, and nothing is uploaded.",
    "seoTitle": "Free Phone QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Phone QR Code Generator",
    "sourceAttribution": {
      label: "View phone payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/phone-qr-code.png",
    "imageAlt": "Preview of the Phone QR Code Generator tool",
    "features": [
      "Opens the dialer with your number",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "sms-qr-code": {
    "id": "sms-qr-code",
    "name": "SMS QR Code Generator",
    "url": getPublicDomain() + "/sms-qr-code",
    "description": "Make an SMS QR code in seconds. Scanning opens a text with your number and message filled in. Free forever, no ads, no sign-up.",
    "seoTitle": "Free SMS QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free SMS QR Code Generator",
    "sourceAttribution": {
      label: "View SMS payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/sms-qr-code.png",
    "imageAlt": "Preview of the SMS QR Code Generator tool",
    "features": [
      "Opens a text message ready to send",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "social-qr-code": {
    "id": "social-qr-code",
    "name": "Social QR Code Generator",
    "url": getPublicDomain() + "/social-qr-code",
    "description": "Make a social media QR code that opens your Instagram, X, TikTok, LinkedIn or other profile. Free, no ads, no sign-up, nothing uploaded.",
    "seoTitle": "Free Social Media QR Code Generator | QRCraftly",
    "heading": "Free Social Media QR Code Generator",
    "sourceAttribution": {
      label: "View social payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/social-qr-code.png",
    "imageAlt": "Preview of the Social QR Code Generator tool",
    "features": [
      "Opens your profile",
      "Instagram, X, TikTok, LinkedIn, YouTube, Facebook, WhatsApp, GitHub, Threads, Bluesky and Telegram",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.SocialNetworkingApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "spreadsheet-to-vcf": {
    id: "spreadsheet-to-vcf",
    name: "Spreadsheet to contact files",
    seoTitle: "Excel or CSV to VCF Converter | QRCraftly",
    url: getPublicDomain() + "/spreadsheet-to-vcf",
    description: "Convert Excel or CSV contacts to a vCard file or ZIP. Match columns and review contacts before downloading, right in your browser.",
    sourceAttribution: { label: "View contact spreadsheet converter source on GitHub", subpath: "src/packages/bulk-csv" },
    image: "/og/spreadsheet-to-vcf.png",
    imageAlt: "QRCraftly spreadsheet to contact files tool",
    features: ["Excel and CSV templates", "Column matching and row preview", "Combined or individual contact files"],
    schemaType: [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    schemaCategory: SchemaCategory.UtilitiesApplication,
    personas: [TargetPersona.SecurityConsciousEnterprise],
    valueProposition: StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "bulk-csv-qr-code": {
    "id": "bulk-csv-qr-code",
    "name": "Bulk CSV Batch QR Code Generator",
    "url": getPublicDomain() + "/bulk-csv-qr-code",
    "description": "Make one QR code per row from a CSV, TXT, or Excel (.xlsx) file in your browser and download the batch as a ZIP.",
    "seoTitle": "Free Bulk QR Code Generator from CSV or Excel | QRCraftly",
    "sourceAttribution": {
      label: "View Rust Excel parser source on GitHub",
      subpath: "crates/excel-parse",
    },
    "image": "/og/bulk-csv-qr-code.png",
    "imageAlt": "Preview of Bulk CSV Batch QR Code Generator tool",
    "features": [
      "One QR code per row of a CSV, TXT, or Excel (.xlsx) file",
      "Download them all as a ZIP",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "text-qr-code": {
    "id": "text-qr-code",
    "name": "Text QR Code Generator",
    "url": getPublicDomain() + "/text-qr-code",
    "description": "Make a text QR code in seconds. Scanning shows your text as written. Free forever, no ads, no sign-up, and your text never leaves your browser.",
    "seoTitle": "Free Text QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free Text QR Code Generator",
    "sourceAttribution": {
      label: "View text payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/text-qr-code.png",
    "imageAlt": "Preview of the Text QR Code Generator tool",
    "features": [
      "Shows your text when scanned",
      "Works offline",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "vcard-qr-code": {
    "id": "vcard-qr-code",
    "name": "vCard QR Code Generator",
    "url": getPublicDomain() + "/vcard-qr-code",
    "description": "Make a vCard QR code in seconds. People save your contact with one scan. Free forever, no ads, no sign-up, and your details stay in your browser.",
    "seoTitle": "Free vCard QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free vCard QR Code Generator",
    "sourceAttribution": {
      label: "View vCard payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/vcard-qr-code.png",
    "imageAlt": "Preview of the vCard QR Code Generator tool",
    "features": [
      "Saves your contact with one scan",
      "vCard 2.1, 3.0, 4.0 and MECARD",
      "X, LinkedIn, Instagram, Facebook and GitHub links",
      "Made in your browser"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.BusinessApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "wifi-qr-code": {
    "id": "wifi-qr-code",
    "name": "WiFi QR Code Generator",
    "url": getPublicDomain() + "/wifi-qr-code",
    "description": "Make a Wi-Fi QR code in seconds. Guests join by scanning. Free forever, no ads, no sign-up, and your password never leaves your browser.",
    "seoTitle": "Free WiFi QR Code Generator, Never Expires | QRCraftly",
    "heading": "Free WiFi QR Code Generator",
    "sourceAttribution": {
      label: "View Wi-Fi payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
    "image": "/og/wifi-qr-code.png",
    "imageAlt": "Preview of the WiFi QR Code Generator tool",
    "features": [
      "Guests join your Wi-Fi by scanning",
      "WPA, WEP, Enterprise and open networks",
      "Hidden networks"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "file-transfer": {
    "id": "file-transfer",
    "name": "Animated QR File Transfer",
    "url": getPublicDomain() + "/file-transfer",
    "description": "Send a file to another device by pointing its camera at animated QR codes. Nothing is uploaded, and the devices need no network between them.",
    "seoTitle": "Offline File Transfer with Animated QR Codes | QRCraftly",
    "image": "/og/file-transfer.png",
    "imageAlt": "Preview of the QRCraftly animated QR file transfer tool",
    "features": [
      "Send files across air gaps between devices with no network and zero uploads",
      "Rateless Luby Transform fountain coding (Prism wire format) so receivers recover dropped frames and join mid-stream",
      "Wallet-compatible BC-UR animated QR stream support",
      "Zero-dependency AGPL-3.0-or-later Rust crates compiled to WebAssembly (fountain-bcur, prism-fec, qr-decode)",
      "Optional end-to-end AES-256-GCM encryption with HKDF-SHA-256 key derivation and SHA-256 integrity checks"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.DeveloperApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.AsynchronousWebWorkerDiagnostics,
  },
  "arcade": {
    "id": "arcade",
    "name": "QR Arcade & Durability Lab",
    "url": getPublicDomain() + "/arcade",
    "description": "Blast or strike your QR code in the browser and watch a live scanner show how much damage it takes before it stops reading.",
    "seoTitle": "QR Arcade: See How Much Damage a QR Code Takes | QRCraftly",
    "sourceAttribution": {
      label: "View scannability engine source on GitHub",
      subpath: "src/packages/scannability",
    },
    "image": "/og/arcade.png",
    "imageAlt": "QR Arcade & Durability Lab: blasting a QR code while a live scanner checks it",
    "features": [
      "Arcade Blaster with plasma bolts, a thermal laser and antimatter rockets",
      "Damage Simulator with precision strikes and artillery barrages",
      "4x4 micro-cell damage, particles and screen shake (calmed under reduced motion)",
      "Live error-correction health bar, with an alarm when a corner square is 20% damaged",
      "Live scanner verdict from the browser's barcode reader, or a built-in reader where it is missing",
      "Tests your own generator design without sending it anywhere"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.AsynchronousWebWorkerDiagnostics,
  },
  "qr-code-scanner": {
    "id": "qr-code-scanner",
    "name": "QR Code Scanner",
    "url": getPublicDomain() + "/qr-code-scanner",
    "description": "Scan a QR code online with your camera or from a photo or screenshot. No app or sign-up, nothing uploaded, and you see the link before it opens.",
    "seoTitle": "QR Code Scanner Online, from Camera or Image | QRCraftly",
    "heading": "QR Code Scanner Online",
    "sourceAttribution": {
      label: "View Rust QR decoder source on GitHub",
      subpath: "crates/qr-decode",
    },
    "image": "/og/qr-code-scanner.png",
    "imageAlt": "QRCraftly QR code scanner reading a code with the camera",
    "features": [
      "Scan with your camera, or from a photo or screenshot",
      "Paste a screenshot with Ctrl+V or drop an image anywhere on the scanner",
      "Shows the real address of a link before you open it, and blocks script links",
      "Readable summaries of WiFi, contact, event, phone and email codes",
      "Open any code in the generator to edit it and make your own",
      "Runs entirely in your browser: no uploads, no app, no account"
    ],
    "schemaType": [SchemaType.SoftwareApplication, SchemaType.WebApplication],
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "qr-code-checker": landingEntry("qr-code-checker", {
    sourceAttribution: {
      label: "View link-safety analyzer source on GitHub",
      subpath: "src/packages/link-safety",
    },
  }),
  "qr-code-size-calculator": landingEntry("qr-code-size-calculator", {
    sourceAttribution: {
      label: "View Rust QR encoder source on GitHub",
      subpath: "crates/qr-encode",
    },
  }),
  "mosaic-qr-code": landingEntry("mosaic-qr-code", {
    sourceAttribution: {
      label: "View QR mosaic matrix source on GitHub",
      subpath: "src/packages/qr-matrix",
    },
  }),
  "qr-code-with-logo": landingEntry("qr-code-with-logo", {
    sourceAttribution: {
      label: "View QR logo matrix source on GitHub",
      subpath: "src/packages/qr-matrix",
    },
  }),
  "google-review-qr-code": landingEntry("google-review-qr-code", {
    sourceAttribution: {
      label: "View Rust QR encoder source on GitHub",
      subpath: "crates/qr-encode",
    },
  }),
  "menu-qr-code": landingEntry("menu-qr-code", {
    sourceAttribution: {
      label: "View Rust QR encoder source on GitHub",
      subpath: "crates/qr-encode",
    },
  }),
  "instagram-qr-code": landingEntry("instagram-qr-code", {
    sourceAttribution: {
      label: "View Instagram payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
  }),
  "whatsapp-qr-code": landingEntry("whatsapp-qr-code", {
    sourceAttribution: {
      label: "View WhatsApp payload source on GitHub",
      subpath: "src/packages/qr-payload",
    },
  }),
  "pdf-qr-code": landingEntry("pdf-qr-code", {
    sourceAttribution: {
      label: "View PDF export source on GitHub",
      subpath: "src/packages/qr-export",
    },
  }),
  "static-qr-code-generator": landingEntry("static-qr-code-generator", {
    sourceAttribution: {
      label: "View Rust QR encoder source on GitHub",
      subpath: "crates/qr-encode",
    },
  }),
  "svg-qr-code": landingEntry("svg-qr-code", {
    sourceAttribution: {
      label: "View SVG export source on GitHub",
      subpath: "src/packages/qr-export",
    },
  }),
  "security": {
    "id": "security",
    "name": "Security & Privacy",
    "url": getPublicDomain() + "/security",
    "description": "What QRCraftly does with your data, what our host Cloudflare can see, how to check it yourself, and how to report a security problem.",
    "seoTitle": "Security & Privacy | QRCraftly",
    "image": "/og/security.png",
    "imageAlt": "Security and privacy at QRCraftly",
    "features": [
      "QR codes are made in your browser, and what you type is never uploaded",
      "File transfers can be encrypted with a key code that stays on the two screens",
      "No analytics, tracking cookies or third-party scripts",
      "Private vulnerability reports by email"
    ],
    // A page about how the project handles data, not an app: no Offer or HowTo in its schema.
    "schemaType": SchemaType.AboutPage,
    "schemaCategory": SchemaCategory.UtilitiesApplication,
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty,
  }
};

export const auxiliaryRegistry: Record<string, AuxiliaryContent> = {
  "videos": {
    "id": "videos",
    "name": "QRCraftly videos",
    "seoTitle": "QR Code Videos: See the Tools at Work | QRCraftly",
    "description": "Short videos of QRCraftly at work: styling a code, blasting one in the QR Arcade, checking a scam sticker and making a Wi-Fi code offline.",
    "image": "/og/videos.png",
    "imageAlt": "QRCraftly videos",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "acknowledgements": {
    "id": "acknowledgements",
    "name": "Open-Source Acknowledgements",
    "seoTitle": "Open-Source Acknowledgements | QRCraftly",
    "description": "Every open-source package whose code QRCraftly sends to your browser, with its version and full license text.",
    "image": "/og/acknowledgements.png",
    "imageAlt": "Open-source acknowledgements - QRCraftly",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "support": {
    "id": "support",
    "name": "QRCraftly Web Troubleshooting Manual",
    "seoTitle": "Troubleshooting & Support | QRCraftly",
    "description": "Fix camera permissions, stalled QR generation, logo export errors and scannability warnings in the QRCraftly web app, and how to contact us.",
    "image": "/og/support.png",
    "imageAlt": "QRCraftly web troubleshooting manual",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides": {
    "id": "guides",
    "name": "QR Code Guides",
    "seoTitle": "QR Code Guides: Plain Answers | QRCraftly",
    "description": "Plain-language guides on why QR codes stop working, static versus dynamic codes and more, with sources. Free, ad-free and nothing tracked.",
    "image": "/og/guides.png",
    "imageAlt": "QR code guides - QRCraftly",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/why-qr-codes-stop-working": {
    "id": "guides/why-qr-codes-stop-working",
    "name": "Why QR codes stop working",
    "seoTitle": "QR Code Not Scanning or Stopped Working? Fixes | QRCraftly",
    "description": "QR code not scanning? Find out if it was switched off, points at a dead page, is hard to read or meets a phone problem, and how to fix each one.",
    "image": "/og/guides-why-qr-codes-stop-working.png",
    "imageAlt": "Why QR codes stop working",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/static-vs-dynamic-qr-codes": {
    "id": "guides/static-vs-dynamic-qr-codes",
    "name": "Static vs dynamic QR codes",
    "seoTitle": "Static vs Dynamic QR Codes: What You Give Up | QRCraftly",
    "description": "Static vs dynamic QR codes compared: editing, scan counts, cost, privacy and what happens if the provider disappears, with a way to keep both.",
    "image": "/og/guides-static-vs-dynamic-qr-codes.png",
    "imageAlt": "Static vs dynamic QR codes",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/how-to-print-a-qr-code-that-scans": {
    "id": "guides/how-to-print-a-qr-code-that-scans",
    "name": "Printing a QR code that scans",
    "seoTitle": "How to Print a QR Code: Size, Margin, Contrast | QRCraftly",
    "description": "The size, quiet zone, contrast and file format that decide whether a printed QR code scans, with a checklist you can run before you send anything to print.",
    "image": "/og/guides-how-to-print-a-qr-code-that-scans.png",
    "imageAlt": "Printing a QR code that scans",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/qr-code-error-correction-explained": {
    "id": "guides/qr-code-error-correction-explained",
    "name": "Error correction explained",
    "seoTitle": "QR Code Error Correction Levels (L, M, Q, H) | QRCraftly",
    "description": "What the four QR code error correction levels recover, what each costs in size, and how to choose one when you add a logo or print on a rough surface.",
    "image": "/og/guides-qr-code-error-correction-explained.png",
    "imageAlt": "Error correction explained",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/qr-code-scams-quishing": {
    "id": "guides/qr-code-scams-quishing",
    "name": "QR code scams (quishing)",
    "seoTitle": "QR Code Scams (Quishing): How to Stay Safe | QRCraftly",
    "description": "How fake QR codes steal logins and payments, the warning signs to look for before you scan, and what to do if you have already scanned one.",
    "image": "/og/guides-qr-code-scams-quishing.png",
    "imageAlt": "QR code scams (quishing)",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/qr-code-without-subscription": {
    "id": "guides/qr-code-without-subscription",
    "name": "QR codes without a subscription",
    "seoTitle": "QR Code Without a Subscription: What to Check | QRCraftly",
    "description": "Need a QR code without a subscription? Static codes need no plan and keep working while their link does. Here is how to check a generator first.",
    "image": "/og/guides-qr-code-without-subscription.png",
    "imageAlt": "QR codes without a subscription",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/developer-integration-guide": {
    "id": "guides/developer-integration-guide",
    "name": "Developer integration guide",
    "seoTitle": "Developer Integration Guide & Architecture Manual | QRCraftly",
    "description": "TypeScript recipes and Web Worker contracts for QRCraftly QR matrices, RFC payloads, contrast audits, CMYK exports, CSV batches and optical transfer.",
    "image": "/og/guides-developer-integration-guide.png",
    "imageAlt": "Developer integration guide",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.AsynchronousWebWorkerDiagnostics
  },
  "guides/qr-code-customization-parameters": {
    "id": "guides/qr-code-customization-parameters",
    "name": "QR code customization guide",
    "seoTitle": "QR Code Customization Guide: Styles, Colors & Logos | QRCraftly",
    "description": "Reference for QR code visual styling: templates, 8 patterns, gradients, 4.5:1 contrast, layouts, borders, CTA frames, logo width caps and Mosaic.",
    "image": "/og/guides-qr-code-customization-parameters.png",
    "imageAlt": "QR code customization guide",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "guides/create-contact-files": {
    id: "guides/create-contact-files",
    name: "Create contact files",
    seoTitle: "Create VCF Contact Files from Excel or a Form | QRCraftly",
    description: "Make a vCard from contact details or an Excel or CSV spreadsheet. Learn the column headers, fix invalid rows, and import into a contacts app.",
    image: "/og/guides-create-contact-files.png",
    imageAlt: "Create contact files guide",
    personas: [TargetPersona.SecurityConsciousEnterprise],
    valueProposition: StrategicValueCategory.ZeroTransitPrivacySovereignty,
  },
  "guides/qr-code-export-and-wallet-options": {
    "id": "guides/qr-code-export-and-wallet-options",
    "name": "Export formats and phone wallets",
    "seoTitle": "QR Code Export Formats, CMYK Prepress & Wallet Cards | QRCraftly",
    "description": "Reference for QR code downloads: PNG, SVG, EPS, PDF, JPEG and WebP, 128 to 8192 px sizes, CMYK vector prepress, clipboard copy and phone wallet cards.",
    "image": "/og/guides-qr-code-export-and-wallet-options.png",
    "imageAlt": "Export formats and phone wallets",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "file-transfer/receive": {
    "id": "file-transfer/receive",
    "name": "Offline Animated QR File Receiver",
    "seoTitle": "Receive Files from Animated QR Codes | QRCraftly",
    "description": "Receive a file by pointing your camera at animated QR codes on another screen. Nothing is uploaded, and no network is needed.",
    "image": "/og/file-transfer-receive.png",
    "imageAlt": "Preview of the QRCraftly animated QR file receiver",
    "personas": [TargetPersona.HealthcareLegal, TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  },
  "_error": {
    "id": "_error",
    "name": "404 Page Not Found",
    "seoTitle": "404 Page Not Found - QRCraftly",
    "description": "The page you are looking for does not exist.",
    "image": "/og-image.png",
    "imageAlt": "404 Page Not Found - QRCraftly",
    "personas": [TargetPersona.HealthcareLegal],
    "valueProposition": StrategicValueCategory.ZeroTransitPrivacySovereignty
  }
};

/**
 * A retired route kept only as a redirect to its canonical replacement.
 */
export interface LegacyRouteContent extends AuxiliaryContent {
  /** Where visitors are redirected (path and query only, never payload content). */
  redirectTo: string;
  /** Canonical path search engines should index instead. */
  canonicalPath: string;
}

/**
 * Retired routes. They are excluded from the sitemap and audits, marked noindex, and point
 * their canonical link at the replacement.
 */
export const legacyRouteRegistry: Record<string, LegacyRouteContent> = {
  "destroy-the-qr": {
    "id": "destroy-the-qr",
    "name": "Destroy the QR (moved to QR Arcade)",
    "seoTitle": "Destroy the QR is now QR Arcade Blaster - QRCraftly",
    "description": "Destroy the QR is now the Arcade Blaster mode of the QR Arcade & Durability Lab.",
    "image": "/og-image.png?type=arcade",
    "imageAlt": "QR Arcade & Durability Lab",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.AsynchronousWebWorkerDiagnostics,
    "redirectTo": "/arcade?mode=blaster",
    "canonicalPath": "/arcade"
  },
  "game": {
    "id": "game",
    "name": "QR Damage Simulator (moved to QR Arcade)",
    "seoTitle": "The QR Damage Simulator is now part of QR Arcade - QRCraftly",
    "description": "The QR Damage Simulator game is now the Damage Simulator mode of the QR Arcade & Durability Lab.",
    "image": "/og-image.png?type=arcade",
    "imageAlt": "QR Arcade & Durability Lab",
    "personas": [TargetPersona.SecurityConsciousEnterprise],
    "valueProposition": StrategicValueCategory.AsynchronousWebWorkerDiagnostics,
    "redirectTo": "/arcade?mode=simulator",
    "canonicalPath": "/arcade"
  }
};

/**
 * Maps a pathname to its registry key: `/` is `index`, and `/wifi-qr-code/` is `wifi-qr-code`.
 * @param path - A pathname.
 * @returns The registry key.
 */
export const getRegistryKeyForPath = (path: string): string => {
  let cleanPath = getSanitizedPath(path);
  if (cleanPath !== "/" && cleanPath.endsWith("/")) {
    cleanPath = cleanPath.slice(0, -1);
  }
  if (cleanPath === "" || cleanPath === "/") {
    return "index";
  }
  const pathLookup = cleanPath.startsWith("/") ? cleanPath.slice(1) : cleanPath;
  return pathLookup;
};

export function getContentById(id: string): ToolContent | AuxiliaryContent | undefined {
  return contentRegistry[id] || auxiliaryRegistry[id] || legacyRouteRegistry[id];
}

export function getContentForPath(path: string): ToolContent | AuxiliaryContent | undefined {
  const key = getRegistryKeyForPath(path);
  return contentRegistry[key] || auxiliaryRegistry[key] || legacyRouteRegistry[key];
}

/**
 * Looks up a retired route.
 * @param path - A pathname.
 * @returns Its redirect entry, or undefined for live routes.
 */
export function getLegacyRedirect(path: string): LegacyRouteContent | undefined {
  return legacyRouteRegistry[getRegistryKeyForPath(path)];
}

export function getMetadataForPath(path: string): { title: string; description: string; image: string; imageAlt: string } {
  const pathLookup = getRegistryKeyForPath(path);

  if (contentRegistry[pathLookup]) {
    const item = contentRegistry[pathLookup];
    return {
      title: item.seoTitle || item.name,
      description: item.description,
      image: item.image || item.ogImage || '/og-image.png',
      imageAlt: item.imageAlt || item.ogImageAlt || item.seoTitle || item.name,
    };
  }
  
  if (auxiliaryRegistry[pathLookup] || legacyRouteRegistry[pathLookup]) {
    const item = auxiliaryRegistry[pathLookup] || legacyRouteRegistry[pathLookup];
    return {
      title: item.seoTitle,
      description: item.description,
      image: item.image || item.ogImage || '/og-image.png',
      imageAlt: item.imageAlt || item.ogImageAlt || item.seoTitle,
    };
  }

  return {
    title: "QRCraftly - Free Custom QR Code Generator",
    description: "Generate beautiful, custom QR codes for free. No sign-up required.",
    image: "/og-image.png",
    imageAlt: "QRCraftly QR Code Example",
  };
}

/**
 * Minimal page-context shape needed to resolve metadata.
 */
export interface MetadataPageContext {
  /** The requested path. */
  urlPathname: string;
  /** Whether this render is the 404 page. */
  is404?: boolean | null;
  /** Status code of an aborted render, if any. */
  abortStatusCode?: number;
}

/**
 * Resolves metadata for a rendered page. The 404 page uses the
 * dedicated `_error` entry instead of inheriting the homepage fallback for an unknown URL.
 * @param pageContext - The Vike page context.
 * @returns Title, description and image metadata.
 */
export function getMetadataForPageContext(pageContext: MetadataPageContext): ReturnType<typeof getMetadataForPath> {
  const isError = Boolean(pageContext.is404) || pageContext.abortStatusCode === 404;
  return getMetadataForPath(isError ? '/_error' : pageContext.urlPathname);
}
