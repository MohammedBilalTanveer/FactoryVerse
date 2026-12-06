/**
 * Interface translations (English is the source of truth and the fallback for any missing key).
 * Scope: the app shell (navigation, account menu, sign-in, camera modes, floor controls, search, roles).
 * Page bodies, work-order text, SOPs and server messages are NOT translated yet.
 * Translations are machine-drafted and have NOT been reviewed by native speakers.
 */
export type UiLang = 'en' | 'hi' | 'kn' | 'ta' | 'te' | 'mr';

export const UI_LANGUAGES: { value: UiLang; label: string; english: string }[] = [
  { value: 'en', label: 'English', english: 'English' },
  { value: 'hi', label: 'हिन्दी', english: 'Hindi' },
  { value: 'kn', label: 'ಕನ್ನಡ', english: 'Kannada' },
  { value: 'ta', label: 'தமிழ்', english: 'Tamil' },
  { value: 'te', label: 'తెలుగు', english: 'Telugu' },
  { value: 'mr', label: 'मराठी', english: 'Marathi' },
];

const en = {
  'nav.world': 'Factory World',
  'nav.maintenance': 'Maintenance',
  'nav.approvals': 'Approvals',
  'nav.inventory': 'Inventory',
  'nav.knowledge': 'Knowledge',
  'nav.analytics': 'Analytics',
  'nav.configuration': 'Configuration',
  'nav.main': 'Main',
  'search.assets': 'Search assets (Ctrl+K)',
  'account.button': 'Switch account or sign out',
  'account.signedInAs': 'Signed in as',
  'account.switch': 'Switch account',
  'account.switchHint': 'Pick another demo person to see the app as that role. No password needed.',
  'account.signOut': 'Sign out (back to the sign-in page)',
  'account.resetDemo': 'Reset demo scenario…',
  'account.menu': 'Account and demo controls',
  'lang.label': 'Language',
  'lang.interface': 'Interface language',
  'signin.tagline': 'Talk to Your Factory',
  'signin.disclaimer': 'Digital-twin-style factory prototype · simulated telemetry · does not control machinery',
  'signin.title': 'Sign in with a demo role',
  'signin.hint': 'Demo accounts only. You can switch account later from the account button at the top right.',
  'signin.builtBy': 'Built by Team VOXELNEX · Build with Google Gemini',
  'role.OPERATOR': 'Operator',
  'role.TECHNICIAN': 'Technician',
  'role.SUPERVISOR': 'Supervisor',
  'role.MANAGER': 'Manager',
  'role.PLANT_ADMIN': 'Plant admin',
  'role.AGENT': 'Agent',
  'camera.mode': 'Camera mode',
  'camera.overview': 'Overview',
  'camera.explore': 'Explore',
  'camera.inspect': 'Inspect',
  'camera.overviewTip': 'Bird’s-eye view of the whole plant',
  'camera.exploreTip': 'Walk the floor at eye height',
  'camera.inspectTip': 'Orbit the selected asset',
  'camera.inspectNeedsAsset': 'Select an asset to inspect it',
  'camera.guided': 'Guided navigation',
  'floor.all': 'ALL',
  'floor.normal': 'Normal',
  'floor.cutaway': 'Cutaway',
  'floor.exploded': 'Exploded',
  'floor.focusRoom': 'Focus room…',
};

export type MessageKey = keyof typeof en;
type Dict = Partial<Record<MessageKey, string>>;

const hi: Dict = {
  'nav.world': 'फैक्ट्री वर्ल्ड', 'nav.maintenance': 'रखरखाव', 'nav.approvals': 'अनुमोदन', 'nav.inventory': 'इन्वेंटरी',
  'nav.knowledge': 'ज्ञान', 'nav.analytics': 'विश्लेषण', 'nav.configuration': 'कॉन्फ़िगरेशन', 'nav.main': 'मुख्य',
  'search.assets': 'मशीनें खोजें (Ctrl+K)',
  'account.button': 'खाता बदलें या साइन आउट करें', 'account.signedInAs': 'इस भूमिका में साइन इन',
  'account.switch': 'खाता बदलें', 'account.switchHint': 'उस भूमिका में ऐप देखने के लिए कोई दूसरा डेमो व्यक्ति चुनें। पासवर्ड की ज़रूरत नहीं।',
  'account.signOut': 'साइन आउट (साइन-इन पेज पर वापस)', 'account.resetDemo': 'डेमो परिदृश्य रीसेट करें…', 'account.menu': 'खाता और डेमो नियंत्रण',
  'lang.label': 'भाषा', 'lang.interface': 'इंटरफ़ेस की भाषा',
  'signin.tagline': 'अपनी फैक्ट्री से बात करें', 'signin.disclaimer': 'डिजिटल-ट्विन शैली का फैक्ट्री प्रोटोटाइप · नकली टेलीमेट्री · मशीनों को नियंत्रित नहीं करता',
  'signin.title': 'डेमो भूमिका से साइन इन करें', 'signin.hint': 'केवल डेमो खाते। आप बाद में ऊपर दाईं ओर खाता बटन से खाता बदल सकते हैं।',
  'signin.builtBy': 'टीम VOXELNEX द्वारा निर्मित · Google Gemini के साथ बनाया',
  'role.OPERATOR': 'ऑपरेटर', 'role.TECHNICIAN': 'तकनीशियन', 'role.SUPERVISOR': 'पर्यवेक्षक', 'role.MANAGER': 'प्रबंधक', 'role.PLANT_ADMIN': 'प्लांट एडमिन', 'role.AGENT': 'एजेंट',
  'camera.mode': 'कैमरा मोड', 'camera.overview': 'अवलोकन', 'camera.explore': 'घूमें', 'camera.inspect': 'निरीक्षण',
  'camera.overviewTip': 'पूरे प्लांट का ऊपर से दृश्य', 'camera.exploreTip': 'आँखों की ऊँचाई पर फ़्लोर पर चलें', 'camera.inspectTip': 'चुनी हुई मशीन के चारों ओर घूमें', 'camera.inspectNeedsAsset': 'निरीक्षण के लिए पहले मशीन चुनें', 'camera.guided': 'निर्देशित नेविगेशन',
  'floor.all': 'सभी', 'floor.normal': 'सामान्य', 'floor.cutaway': 'कटअवे', 'floor.exploded': 'विस्फोटित', 'floor.focusRoom': 'कमरा चुनें…',
};

const kn: Dict = {
  'nav.world': 'ಫ್ಯಾಕ್ಟರಿ ವರ್ಲ್ಡ್', 'nav.maintenance': 'ನಿರ್ವಹಣೆ', 'nav.approvals': 'ಅನುಮೋದನೆಗಳು', 'nav.inventory': 'ಸಂಗ್ರಹ',
  'nav.knowledge': 'ಜ್ಞಾನ', 'nav.analytics': 'ವಿಶ್ಲೇಷಣೆ', 'nav.configuration': 'ಸಂರಚನೆ', 'nav.main': 'ಮುಖ್ಯ',
  'search.assets': 'ಯಂತ್ರಗಳನ್ನು ಹುಡುಕಿ (Ctrl+K)',
  'account.button': 'ಖಾತೆ ಬದಲಿಸಿ ಅಥವಾ ಸೈನ್ ಔಟ್ ಮಾಡಿ', 'account.signedInAs': 'ಈ ಪಾತ್ರದಲ್ಲಿ ಸೈನ್ ಇನ್',
  'account.switch': 'ಖಾತೆ ಬದಲಿಸಿ', 'account.switchHint': 'ಆ ಪಾತ್ರದಲ್ಲಿ ಆಪ್ ನೋಡಲು ಬೇರೆ ಡೆಮೊ ವ್ಯಕ್ತಿಯನ್ನು ಆರಿಸಿ. ಪಾಸ್‌ವರ್ಡ್ ಬೇಡ.',
  'account.signOut': 'ಸೈನ್ ಔಟ್ (ಸೈನ್-ಇನ್ ಪುಟಕ್ಕೆ ಹಿಂತಿರುಗಿ)', 'account.resetDemo': 'ಡೆಮೊ ಸನ್ನಿವೇಶ ಮರುಹೊಂದಿಸಿ…', 'account.menu': 'ಖಾತೆ ಮತ್ತು ಡೆಮೊ ನಿಯಂತ್ರಣಗಳು',
  'lang.label': 'ಭಾಷೆ', 'lang.interface': 'ಇಂಟರ್ಫೇಸ್ ಭಾಷೆ',
  'signin.tagline': 'ನಿಮ್ಮ ಫ್ಯಾಕ್ಟರಿಯೊಂದಿಗೆ ಮಾತನಾಡಿ', 'signin.disclaimer': 'ಡಿಜಿಟಲ್-ಟ್ವಿನ್ ಶೈಲಿಯ ಫ್ಯಾಕ್ಟರಿ ಮಾದರಿ · ಅನುಕರಿಸಿದ ಟೆಲಿಮೆಟ್ರಿ · ಯಂತ್ರಗಳನ್ನು ನಿಯಂತ್ರಿಸುವುದಿಲ್ಲ',
  'signin.title': 'ಡೆಮೊ ಪಾತ್ರದೊಂದಿಗೆ ಸೈನ್ ಇನ್ ಮಾಡಿ', 'signin.hint': 'ಡೆಮೊ ಖಾತೆಗಳು ಮಾತ್ರ. ನಂತರ ಮೇಲಿನ ಬಲದ ಖಾತೆ ಬಟನ್‌ನಿಂದ ಖಾತೆ ಬದಲಿಸಬಹುದು.',
  'signin.builtBy': 'ತಂಡ VOXELNEX ನಿರ್ಮಿಸಿದೆ · Google Gemini ಜೊತೆ ನಿರ್ಮಾಣ',
  'role.OPERATOR': 'ಆಪರೇಟರ್', 'role.TECHNICIAN': 'ತಂತ್ರಜ್ಞ', 'role.SUPERVISOR': 'ಮೇಲ್ವಿಚಾರಕ', 'role.MANAGER': 'ವ್ಯವಸ್ಥಾಪಕ', 'role.PLANT_ADMIN': 'ಪ್ಲಾಂಟ್ ಅಡ್ಮಿನ್', 'role.AGENT': 'ಏಜೆಂಟ್',
  'camera.mode': 'ಕ್ಯಾಮೆರಾ ಮೋಡ್', 'camera.overview': 'ಅವಲೋಕನ', 'camera.explore': 'ಸುತ್ತಾಡಿ', 'camera.inspect': 'ಪರಿಶೀಲಿಸಿ',
  'camera.overviewTip': 'ಇಡೀ ಪ್ಲಾಂಟ್‌ನ ಮೇಲಿನಿಂದ ನೋಟ', 'camera.exploreTip': 'ಕಣ್ಣಿನ ಎತ್ತರದಲ್ಲಿ ಮಹಡಿಯಲ್ಲಿ ನಡೆಯಿರಿ', 'camera.inspectTip': 'ಆಯ್ದ ಯಂತ್ರದ ಸುತ್ತ ತಿರುಗಿ', 'camera.inspectNeedsAsset': 'ಪರಿಶೀಲಿಸಲು ಮೊದಲು ಯಂತ್ರ ಆಯ್ಕೆಮಾಡಿ', 'camera.guided': 'ಮಾರ್ಗದರ್ಶಿತ ನ್ಯಾವಿಗೇಶನ್',
  'floor.all': 'ಎಲ್ಲಾ', 'floor.normal': 'ಸಾಮಾನ್ಯ', 'floor.cutaway': 'ಕಟ್‌ಅವೇ', 'floor.exploded': 'ವಿಭಜಿತ', 'floor.focusRoom': 'ಕೊಠಡಿ ಆಯ್ಕೆಮಾಡಿ…',
};

const ta: Dict = {
  'nav.world': 'தொழிற்சாலை உலகம்', 'nav.maintenance': 'பராமரிப்பு', 'nav.approvals': 'ஒப்புதல்கள்', 'nav.inventory': 'இருப்பு',
  'nav.knowledge': 'அறிவு', 'nav.analytics': 'பகுப்பாய்வு', 'nav.configuration': 'கட்டமைப்பு', 'nav.main': 'முதன்மை',
  'search.assets': 'இயந்திரங்களைத் தேடுங்கள் (Ctrl+K)',
  'account.button': 'கணக்கை மாற்று அல்லது வெளியேறு', 'account.signedInAs': 'இந்தப் பங்கில் உள்நுழைந்துள்ளீர்கள்',
  'account.switch': 'கணக்கை மாற்று', 'account.switchHint': 'அந்தப் பங்கில் செயலியைப் பார்க்க வேறு டெமோ நபரைத் தேர்ந்தெடுக்கவும். கடவுச்சொல் தேவையில்லை.',
  'account.signOut': 'வெளியேறு (உள்நுழைவுப் பக்கத்திற்கு)', 'account.resetDemo': 'டெமோ சூழலை மீட்டமை…', 'account.menu': 'கணக்கு மற்றும் டெமோ கட்டுப்பாடுகள்',
  'lang.label': 'மொழி', 'lang.interface': 'இடைமுக மொழி',
  'signin.tagline': 'உங்கள் தொழிற்சாலையுடன் பேசுங்கள்', 'signin.disclaimer': 'டிஜிட்டல்-ட்வின் பாணி தொழிற்சாலை முன்மாதிரி · உருவகப்படுத்தப்பட்ட டெலிமெட்ரி · இயந்திரங்களைக் கட்டுப்படுத்தாது',
  'signin.title': 'டெமோ பங்குடன் உள்நுழைக', 'signin.hint': 'டெமோ கணக்குகள் மட்டும். பின்னர் மேல் வலதுபுறம் உள்ள கணக்குப் பொத்தானில் கணக்கை மாற்றலாம்.',
  'signin.builtBy': 'குழு VOXELNEX உருவாக்கியது · Google Gemini உடன் உருவாக்கு',
  'role.OPERATOR': 'இயக்குநர்', 'role.TECHNICIAN': 'தொழில்நுட்பர்', 'role.SUPERVISOR': 'மேற்பார்வையாளர்', 'role.MANAGER': 'மேலாளர்', 'role.PLANT_ADMIN': 'ஆலை நிர்வாகி', 'role.AGENT': 'முகவர்',
  'camera.mode': 'கேமரா பயன்முறை', 'camera.overview': 'மேலோட்டம்', 'camera.explore': 'சுற்றிப்பார்', 'camera.inspect': 'ஆய்வு',
  'camera.overviewTip': 'முழு ஆலையின் மேலிருந்து பார்வை', 'camera.exploreTip': 'கண் உயரத்தில் தளத்தில் நடக்கவும்', 'camera.inspectTip': 'தேர்ந்த இயந்திரத்தைச் சுற்றி வரவும்', 'camera.inspectNeedsAsset': 'ஆய்வுக்கு முதலில் இயந்திரத்தைத் தேர்ந்தெடுக்கவும்', 'camera.guided': 'வழிகாட்டும் வழிசெலுத்தல்',
  'floor.all': 'அனைத்தும்', 'floor.normal': 'இயல்பு', 'floor.cutaway': 'வெட்டுக்காட்சி', 'floor.exploded': 'பிரித்த காட்சி', 'floor.focusRoom': 'அறையைத் தேர்ந்தெடு…',
};

const te: Dict = {
  'nav.world': 'ఫ్యాక్టరీ వరల్డ్', 'nav.maintenance': 'నిర్వహణ', 'nav.approvals': 'ఆమోదాలు', 'nav.inventory': 'నిల్వ',
  'nav.knowledge': 'జ్ఞానం', 'nav.analytics': 'విశ్లేషణ', 'nav.configuration': 'కాన్ఫిగరేషన్', 'nav.main': 'ప్రధాన',
  'search.assets': 'యంత్రాలను వెతకండి (Ctrl+K)',
  'account.button': 'ఖాతా మార్చండి లేదా సైన్ అవుట్ చేయండి', 'account.signedInAs': 'ఈ పాత్రలో సైన్ ఇన్ అయ్యారు',
  'account.switch': 'ఖాతా మార్చండి', 'account.switchHint': 'ఆ పాత్రలో యాప్ చూడడానికి మరో డెమో వ్యక్తిని ఎంచుకోండి. పాస్‌వర్డ్ అవసరం లేదు.',
  'account.signOut': 'సైన్ అవుట్ (సైన్-ఇన్ పేజీకి తిరిగి)', 'account.resetDemo': 'డెమో దృశ్యాన్ని రీసెట్ చేయండి…', 'account.menu': 'ఖాతా మరియు డెమో నియంత్రణలు',
  'lang.label': 'భాష', 'lang.interface': 'ఇంటర్‌ఫేస్ భాష',
  'signin.tagline': 'మీ ఫ్యాక్టరీతో మాట్లాడండి', 'signin.disclaimer': 'డిజిటల్-ట్విన్ శైలి ఫ్యాక్టరీ నమూనా · అనుకరణ టెలిమెట్రీ · యంత్రాలను నియంత్రించదు',
  'signin.title': 'డెమో పాత్రతో సైన్ ఇన్ చేయండి', 'signin.hint': 'డెమో ఖాతాలు మాత్రమే. తర్వాత పైన కుడివైపు ఖాతా బటన్‌తో ఖాతా మార్చవచ్చు.',
  'signin.builtBy': 'టీమ్ VOXELNEX రూపొందించింది · Google Gemini తో నిర్మాణం',
  'role.OPERATOR': 'ఆపరేటర్', 'role.TECHNICIAN': 'టెక్నీషియన్', 'role.SUPERVISOR': 'సూపర్‌వైజర్', 'role.MANAGER': 'మేనేజర్', 'role.PLANT_ADMIN': 'ప్లాంట్ అడ్మిన్', 'role.AGENT': 'ఏజెంట్',
  'camera.mode': 'కెమెరా మోడ్', 'camera.overview': 'అవలోకనం', 'camera.explore': 'తిరగండి', 'camera.inspect': 'పరిశీలించు',
  'camera.overviewTip': 'మొత్తం ప్లాంట్‌ను పైనుండి చూడండి', 'camera.exploreTip': 'కంటి ఎత్తులో ఫ్లోర్‌పై నడవండి', 'camera.inspectTip': 'ఎంచుకున్న యంత్రం చుట్టూ తిరగండి', 'camera.inspectNeedsAsset': 'పరిశీలించడానికి ముందు యంత్రాన్ని ఎంచుకోండి', 'camera.guided': 'మార్గనిర్దేశిత నావిగేషన్',
  'floor.all': 'అన్నీ', 'floor.normal': 'సాధారణ', 'floor.cutaway': 'కట్‌అవే', 'floor.exploded': 'విడదీసిన', 'floor.focusRoom': 'గదిని ఎంచుకోండి…',
};

const mr: Dict = {
  'nav.world': 'फॅक्टरी वर्ल्ड', 'nav.maintenance': 'देखभाल', 'nav.approvals': 'मंजुरी', 'nav.inventory': 'साठा',
  'nav.knowledge': 'ज्ञान', 'nav.analytics': 'विश्लेषण', 'nav.configuration': 'कॉन्फिगरेशन', 'nav.main': 'मुख्य',
  'search.assets': 'यंत्रे शोधा (Ctrl+K)',
  'account.button': 'खाते बदला किंवा साइन आउट करा', 'account.signedInAs': 'या भूमिकेत साइन इन',
  'account.switch': 'खाते बदला', 'account.switchHint': 'त्या भूमिकेत अॅप पाहण्यासाठी दुसरी डेमो व्यक्ती निवडा. पासवर्ड नको.',
  'account.signOut': 'साइन आउट (साइन-इन पानावर परत)', 'account.resetDemo': 'डेमो परिस्थिती रीसेट करा…', 'account.menu': 'खाते आणि डेमो नियंत्रणे',
  'lang.label': 'भाषा', 'lang.interface': 'इंटरफेस भाषा',
  'signin.tagline': 'तुमच्या फॅक्टरीशी बोला', 'signin.disclaimer': 'डिजिटल-ट्विन शैलीचा फॅक्टरी प्रोटोटाइप · नकली टेलिमेट्री · यंत्रांवर नियंत्रण ठेवत नाही',
  'signin.title': 'डेमो भूमिकेने साइन इन करा', 'signin.hint': 'फक्त डेमो खाती. नंतर वर उजवीकडील खाते बटणावरून खाते बदलता येईल.',
  'signin.builtBy': 'टीम VOXELNEX ने बनवले · Google Gemini सोबत बनवले',
  'role.OPERATOR': 'ऑपरेटर', 'role.TECHNICIAN': 'तंत्रज्ञ', 'role.SUPERVISOR': 'पर्यवेक्षक', 'role.MANAGER': 'व्यवस्थापक', 'role.PLANT_ADMIN': 'प्लांट अॅडमिन', 'role.AGENT': 'एजंट',
  'camera.mode': 'कॅमेरा मोड', 'camera.overview': 'आढावा', 'camera.explore': 'फिरा', 'camera.inspect': 'तपासा',
  'camera.overviewTip': 'संपूर्ण प्लांटचे वरून दृश्य', 'camera.exploreTip': 'डोळ्यांच्या उंचीवर मजल्यावर चाला', 'camera.inspectTip': 'निवडलेल्या यंत्राभोवती फिरा', 'camera.inspectNeedsAsset': 'तपासण्यासाठी आधी यंत्र निवडा', 'camera.guided': 'मार्गदर्शित नेव्हिगेशन',
  'floor.all': 'सर्व', 'floor.normal': 'सामान्य', 'floor.cutaway': 'कटअवे', 'floor.exploded': 'विलग', 'floor.focusRoom': 'खोली निवडा…',
};

export const MESSAGES: Record<UiLang, Dict> = { en, hi, kn, ta, te, mr };
export const EN_MESSAGES = en;
