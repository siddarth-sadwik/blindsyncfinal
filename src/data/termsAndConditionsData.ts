export interface TermsSectionItem {
  number: string;
  title: string;
  paragraphs: string[];
}

export const BLINDSYNC_TERMS_SECTIONS: TermsSectionItem[] = [
  {
    number: 'Section 01',
    title: 'Acceptance of Terms & Core Agreement',
    paragraphs: [
      'By registering an account, claiming a @handle, participating in the Sunday SyncDrop, creating or joining a broadcast, or interacting within BlindSync, you agree to be bound by these Terms of Service & Community Safety Regulations. If you do not agree, discontinue using the Platform immediately.',
    ],
  },
  {
    number: 'Section 02',
    title: 'Eligibility & Mandatory 18+ Age Threshold',
    paragraphs: [
      'You must be at least 18 years of age to access any feature of BlindSync (including Blind Date 18+, Blind Friend 1v1, Blind Sneak Out, Blind Online Meet, and Blind GC). Misrepresenting age, gender, or locality, or using burner accounts/bots results in an immediate permanent device ban (Hardware ID ban).',
    ],
  },
  {
    number: 'Section 03',
    title: 'Community Code & Zero Tolerance Policy',
    paragraphs: [
      'Zero tolerance for harassment, intimidation, stalking, cyberbullying, hate speech, or non-consensual explicit content. Arranging commercial sexual services, drug/narcotic exchanges, or doxxing private contact details triggers instant permanent termination and legal reporting.',
    ],
  },
  {
    number: 'Section 04',
    title: 'Physical Meetup Protocol & Public Venue Mandate',
    paragraphs: [
      'All real-world meetups arranged through broadcasts or matches must take place solely in verified, public, high-traffic commercial spaces (cafes, gyms, indoor arenas, public parks). Meeting in private residences, hotel rooms, or secluded vehicles on a first encounter strictly violates safety policy. Either participant may leave at any time.',
    ],
  },
  {
    number: 'Section 05',
    title: 'Identity Privacy & Blurred Avatars',
    paragraphs: [
      'User avatars remain blurred across waitlists and feeds until mutual consent is reached. You expressly agree never to screenshot, record, archive, or redistribute photos, bios, or conversation transcripts outside the application.',
    ],
  },
  {
    number: 'Section 06',
    title: 'Attendance Commitment & Sync Score Deductions',
    paragraphs: [
      'Every user maintains a baseline Sync Score (100 Points). Ghosting or failing to attend a confirmed broadcast or Blind Date meetup without at least 2 hours prior cancellation deducts 30 Sync Points. Dropping below 60 Points locks the user out of the Sunday SyncDrop and public broadcasts.',
    ],
  },
  {
    number: 'Section 07',
    title: 'Chat Engine Limitations & Guardrails',
    paragraphs: [
      'Standard 1v1 chats are capped at 12 free messages to prevent endless superficial texting. At message #8, a mandatory system notice instructs users to exchange social handles before the chat locks at message #12. Coordination chats expire and wipe transcripts 24 hours post-meetup.',
    ],
  },
  {
    number: 'Section 08',
    title: 'In-App Purchases & Refund Policy',
    paragraphs: [
      'Passes (such as the ₹149 7-day unlimited coordination pass) unlock digital features instantly upon payment via UPI/Gateway. All purchases are non-refundable once activated. Banned accounts forfeit active passes and accumulated Sync Coins.',
    ],
  },
  {
    number: 'Section 09',
    title: 'Disclaimer of Warranties & Liability Waiver',
    paragraphs: [
      'BlindSync functions as an automated peer-to-peer directory and does not conduct criminal background checks or physical identity audits. You voluntarily assume all inherent physical risks associated with real-world meetups. BlindSync holds zero liability for personal conduct, negligence, property loss, or injury during offline encounters.',
    ],
  },
  {
    number: 'Section 10',
    title: 'Hardware ID Bans & Grievance Redressal',
    paragraphs: [
      'Severe violations trigger a permanent cryptographic Hardware ID / Device UUID ban preventing re-registration on the physical device. Safety tickets can be filed via the in-app Report Modal or at safety@blindsync.app, prioritized within 2 hours.',
    ],
  },
  {
    number: 'Section 11',
    title: 'Governing Law & Legal Jurisdiction',
    paragraphs: [
      'These Terms and any dispute arising out of or related to the Platform are governed in accordance with the substantive laws of India, subject exclusively to the jurisdiction of the competent courts of Hyderabad, Telangana, India.',
    ],
  },
  {
    number: 'Section 12',
    title: 'Emergency & Critical Safety Protocol',
    paragraphs: [
      'In-App Safety Trigger: The Platform provides an integrated emergency report and session-flagging tool. In the event of immediate physical danger, medical emergency, or criminal threat, users must contact local law enforcement authorities (Dial 112 in India) immediately rather than relying on in-app ticketing.',
      'Post-Incident Preservation: If an emergency or physical incident is reported, BlindSync reserves the right to lock and cryptographically preserve device IDs, timestamps, venue tags, and access metadata for immediate handover to certified law enforcement agencies upon statutory notice.',
    ],
  },
  {
    number: 'Section 13',
    title: 'Third-Party Venues & Establishment Non-Affiliation',
    paragraphs: [
      'Independent Commercial Spaces: Recommended or user-pinned venues (e.g., Cult.fit, Third Wave Coffee, sports arenas, cafes) are independent third-party commercial entities. BlindSync claims no endorsement, commercial partnership, sponsorship, or supervisory authority over these establishments unless explicitly designated as an "Official BlindSync Partner Venue."',
      'Bill Settlement & Financial Independence: All consumption, table reservations, court bookings, equipment rentals, and venue entry charges incurred during a meetup are the sole mutual liability of the participating individuals. BlindSync bears zero responsibility for unpaid bills, disputes over shared expenses, or ticketing cancellations.',
      'Establishment Rules Compliance: Users must adhere to all dress codes, entry policies, operating hours, and code of conduct set forth by the physical venue chosen for the meetup.',
    ],
  },
  {
    number: 'Section 14',
    title: 'Digital Safety, External Links & Anti-Phishing',
    paragraphs: [
      'Malicious Links & Solicitation: Disseminating phishing URLs, third-party betting links, multi-level marketing (MLM) schemes, external APK downloads, or unsolicited promotional campaigns inside broadcasts or 1v1 chat rooms is strictly prohibited.',
      'Off-Platform Payment Schemes: Requesting advances, fuel money, "cab fare," ticket deposits, or crypto transfers before or during an initial meetup is classified as fraudulent intent and triggers an instant, unappealable hardware ban.',
    ],
  },
  {
    number: 'Section 15',
    title: 'Specific Mode Regulations (Sneak Out, Group Chat & Online Meet)',
    paragraphs: [
      'Blind Sneak Out (Instant Rendezvous): Because Sneak Out coordinates spontaneous, short-notice public linkups, users must verify that designated venues are active, well-lit, and open to the public at the time of synchronization. Night-time meetups must strictly avoid isolated zones.',
      'Blind GC (Group of 5 Dynamics): In group rooms, collective community standards apply. If a participant is reported by three or more members of the same group for disruptive, hostile, or non-consensual behavior, that user is instantly ejected from the session with a 15-point Sync Score penalty.',
      'Blind Online Meet (Audio/Video Streams): Recording, streaming, or broadcasting private group audio or video sessions to external platforms (YouTube, Twitch, Instagram, Discord) without the unanimous, verbal, recorded consent of every participant is a criminal violation of privacy policy.',
    ],
  },
  {
    number: 'Section 16',
    title: 'Synthetic Media, Deepfakes & Catfishing Prohibitions',
    paragraphs: [
      'Authentic Representation: All uploaded profile photos must represent the actual user. The use of generative AI avatars, deepfakes, celebrity photos, stock photography, or unauthorized images of another living individual is forbidden.',
      'Biometric & Facial Verification Integrity: Attempting to bypass the photo upload privacy filter using corrupted files, graphic icons, or deceptive framing to circumvent moderation flags will lead to immediate waitlist disqualification.',
    ],
  },
  {
    number: 'Section 17',
    title: 'Account Inactivity, Handle Recycling & Termination',
    paragraphs: [
      'Dormant Handles: BlindSync handles (@handle) represent unique, finite identifiers within the ecosystem. Accounts with zero logins, broadcasts, or waitlist interactions for a continuous period of 180 days are considered dormant, and the @handle may be reclaimed and re-allocated.',
      'Voluntary Deletion & "Right to Be Forgotten": Users may permanently delete their account at any time via Profile Settings. Upon confirmed account termination, all personal identifiers, blurred profile photos, and active waitlist entries are purged from active database tables within 48 hours.',
    ],
  },
  {
    number: 'Section 18',
    title: 'Geolocation Precision & Radius Parameters',
    paragraphs: [
      'Approximate Area Selection: BlindSync relies on privacy-preserving, neighborhood-level text tags (e.g., Gachibowli, HYD, Kondapur, Indiranagar, BLR) rather than intrusive, continuous background GPS tracking.',
      'Filtering Bounds (5km, 10km, 15km): Broadcast radius ranges are calculated based on registered locality centroids. Users acknowledge that neighborhood proximity filters are algorithmic approximations designed to protect exact domestic addresses while enabling local discoverability.',
    ],
  },
  {
    number: 'Section 19',
    title: 'Peer Disputes & Platform Neutrality',
    paragraphs: [
      'No Mediation Obligation: BlindSync does not act as an arbitrator, mediator, or judge in interpersonal social disagreements, romantic fallouts, split-bill arguments, or mutual personality clashes.',
      'Neutrality: The Platform’s sole administrative action in peer disputes is evaluating objective breaches of written safety rules (harassment, doxxing, ghosting, unsolicited explicit conduct) and applying automated score deductions or access bans accordingly.',
    ],
  },
  {
    number: 'Section 20',
    title: 'Intellectual Property, Mascots & Brand Assets',
    paragraphs: [
      'Proprietary IP: The name "BlindSync," the 3D Infinity Eye emblem, the Sunday SyncDrop brand, the official cartoon mascots, the Neo-Brutalist design language, and custom interface layouts are the exclusive intellectual property of the Platform operators.',
      'Unauthorized Commercial Use: Scraping UI components, extracting mascot vector artwork, reproducing the brand identity, or deploying counterfeit clone platforms constitutes copyright infringement and will be met with immediate legal injunctions.',
    ],
  },
  {
    number: 'Section 21',
    title: 'Modifications to Safety Regulations',
    paragraphs: [
      'BlindSync reserves the right to amend, augment, or restate these regulations at any time to reflect legislative updates, platform expansions, or emerging safety standards. Continued use of the Platform following published updates constitutes legally binding acceptance of the revised regulations.',
    ],
  },
];
