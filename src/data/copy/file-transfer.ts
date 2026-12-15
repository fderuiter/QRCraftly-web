import type { ToolCopy } from './types';

/** Technical protocol FAQs shared between the sender and receiver file-transfer routes. */
const PROTOCOL_FAQS: NonNullable<ToolCopy['faqs']> = [
  {
    question: 'How does rateless fountain coding recover dropped frames?',
    answer:
      'QRCraftly splits a file into blocks and emits a continuous stream of Luby Transform (LT) fountain droplets in the Prism wire format, backed by an optional sparse LDPC precode. Because each droplet is a linear combination of source blocks, the receiver can join mid-stream, ignore missed frames caused by glare or motion, and reassemble the file as soon as enough unique droplets are decoded—without needing a network back-channel.',
  },
  {
    question: 'Is the animated QR transfer compatible with BC-UR hardware wallets?',
    answer:
      'Yes. Enabling Wallet-compatible (BC-UR) mode switches the sender to Blockchain Commons Uniform Resources (UR) framing, and the receiver automatically detects and decodes incoming BC-UR streams so air-gapped wallets and standard BC-UR tools can interoperate with QRCraftly.',
  },
  {
    question: 'Does the transfer engine really run offline with zero dependencies?',
    answer:
      'Yes. The optical encoder, fountain matrix solver, forward error correction, and QR decoder are implemented in QRCraftly’s zero-dependency AGPL-3.0-or-later Rust crates (fountain-bcur, prism-fec, and qr-decode) compiled to WebAssembly and run inside browser Web Workers. Nothing is uploaded to a server and no third-party scripts are loaded.',
  },
  {
    question: 'How does optional end-to-end encryption work for private transfers?',
    answer:
      'When Private transfer is switched on, the sender generates a random per-transfer key code and manifest salt, expands them via HKDF-SHA-256 into separate encryption and session keys, authenticates the session ID with HMAC-SHA-256, and seals every block with AES-256-GCM before QR framing. Keys remain strictly in volatile browser memory, and the receiver verifies the file’s SHA-256 digest before saving.',
  },
];

/** The how-to steps and FAQs of the file-transfer sender page. */
export const copy: ToolCopy = {
  howTo: {
    name: 'How to Send a File with Animated QR Codes',
    description: 'Send a file from one screen to another device’s camera, with no network between them.',
    steps: [
      {
        name: 'Choose a file',
        text: 'Choose or drop the file, or a folder, you want to send.',
      },
      {
        name: 'Open the receiver',
        text: 'On the other device, open the receive page and point its camera at the animated code.',
      },
      {
        name: 'Set the speed',
        text: 'Start slow, and raise the transfer speed if the receiver keeps up.',
      },
    ],
  },
  faqs: [
    {
      question: 'Is the animated QR stream a problem for people sensitive to flashing light?',
      answer:
        'It can be. The sender shows a high-contrast pattern that changes 2 to 24 times a second; presets above Safe exceed the three flashes a second that accessibility guidelines treat as a seizure risk. Before the first transfer of a visit you see a notice. If your device asks for reduced motion, the pace starts at Safe (2 frames per second), the slowest, and you confirm once more before the stream starts. Pause, or the Escape key, stops the pattern at once, and the animation stays inside the QR code itself: nothing else on the screen flashes. If flashing light affects you, look away or ask someone else to hold the phone.',
    },
    ...PROTOCOL_FAQS,
  ],
};

/** The how-to steps and FAQs of the file-transfer receiver page. */
export const receiveCopy: ToolCopy = {
  howTo: {
    name: 'How to Receive a File from Animated QR Codes',
    description: 'Capture an animated transfer stream with your camera or a recorded video, completely offline.',
    steps: [
      {
        name: 'Start the camera or pick a video',
        text: 'Choose Camera Feed to scan another screen live, or switch to Video File to decode a recording locally.',
      },
      {
        name: 'Aim at the animated QR stream',
        text: 'Keep the QR code inside the viewfinder with even lighting. Rateless fountain coding lets you join at any point and recovers dropped frames automatically.',
      },
      {
        name: 'Verify and save the file',
        text: 'If the transfer is encrypted, enter the sender’s key code. Once reassembly completes, QRCraftly verifies the SHA-256 hash before you save the file.',
      },
    ],
  },
  faqs: [...PROTOCOL_FAQS],
};
