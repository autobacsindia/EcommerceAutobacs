/**
 * The emoji picker's list: groups, and words to search by. Generated once from the
 * Unicode names plus the words staff would type; kept to emoji every phone since
 * Android 10 can draw. Pure data — tests/emoji.test.ts.
 */
export type EmojiGroup = { name: string; icon: string; items: readonly (readonly [emoji: string, words: string])[] };

export const EMOJI_GROUPS: readonly EmojiGroup[] = [
  { name: 'Smileys', icon: '😀', items: [
    ['😀', 'grinning'], ['😃', 'smiling with open mouth'], ['😄', 'smiling with open mouth and smiling eyes'], ['😁', 'grinning with smiling eyes'],
    ['😆', 'smiling with open mouth and tightly closed eyes'], ['😅', 'smiling with open mouth and cold sweat'],
    ['🤣', 'rolling on the floor laughing lol laugh rofl'], ['😂', 'face with tears of joy lol laugh joy'], ['🙂', 'slightly smiling'],
    ['🙃', 'upside down'], ['😉', 'winking'], ['😊', 'smiling with smiling eyes smile happy'], ['😇', 'smiling with halo'],
    ['🥰', 'smiling with smiling eyes and three hearts love'], ['😍', 'smiling with heart shaped eyes love'], ['🤩', 'grinning with star eyes'],
    ['😘', 'face throwing a kiss'], ['😗', 'kissing'], ['😚', 'kissing with closed eyes'], ['😙', 'kissing with smiling eyes'],
    ['🥲', 'smiling with tear'], ['😋', 'face savouring delicious food'], ['😛', 'face with stuck out tongue'],
    ['😜', 'face with stuck out tongue and winking eye'], ['🤪', 'grinning with one large and one small eye'],
    ['😝', 'face with stuck out tongue and tightly closed eyes'], ['🤑', 'money mouth'], ['🤗', 'hugging'],
    ['🤭', 'smiling with smiling eyes and hand covering mouth'], ['🤫', 'face with finger covering closed lips'], ['🤔', 'thinking think hmm'],
    ['🤐', 'zipper mouth'], ['🤨', 'face with one eyebrow raised'], ['😐', 'neutral'], ['😑', 'expressionless'], ['😶', 'face without mouth'],
    ['😏', 'smirking'], ['😒', 'unamused'], ['🙄', 'face with rolling eyes'], ['😬', 'grimacing'], ['🤥', 'lying'], ['😌', 'relieved'], ['😔', 'pensive'],
    ['😪', 'sleepy'], ['🤤', 'drooling'], ['😴', 'sleeping'], ['😷', 'face with medical mask'], ['🤒', 'face with thermometer'],
    ['🤕', 'face with head bandage'], ['🤢', 'nauseated'], ['🤮', 'face with open mouth vomiting'], ['🤧', 'sneezing'], ['🥵', 'overheated'],
    ['🥶', 'freezing'], ['🥴', 'face with uneven eyes and wavy mouth'], ['😵', 'dizzy'], ['🤯', 'shocked with exploding head'],
    ['🤠', 'face with cowboy hat'], ['🥳', 'face with party horn and party hat birthday party'], ['🥸', 'disguised'], ['😎', 'smiling with sunglasses'],
    ['🤓', 'nerd'], ['🧐', 'face with monocle'], ['😕', 'confused'], ['😟', 'worried'], ['🙁', 'slightly frowning'], ['😮', 'face with open mouth'],
    ['😯', 'hushed'], ['😲', 'astonished'], ['😳', 'flushed'], ['🥺', 'face with pleading eyes'], ['😦', 'frowning with open mouth'], ['😧', 'anguished'],
    ['😨', 'fearful'], ['😰', 'face with open mouth and cold sweat'], ['😥', 'disappointed but relieved'], ['😢', 'crying sad cry'],
    ['😭', 'loudly crying cry sad'], ['😱', 'face screaming in fear'], ['😖', 'confounded'], ['😣', 'persevering'], ['😞', 'disappointed'],
    ['😓', 'face with cold sweat'], ['😩', 'weary'], ['😫', 'tired'], ['🥱', 'yawning'], ['😤', 'face with look of triumph'], ['😡', 'pouting angry'],
    ['😠', 'angry angry'], ['🤬', 'serious with symbols covering mouth'], ['😈', 'smiling with horns'], ['💀', 'skull'], ['💩', 'pile of poo'],
    ['🤡', 'clown'], ['👻', 'ghost'], ['👽', 'extraterrestrial alien'], ['🤖', 'robot'], ['🙈', 'see no evil monkey'], ['🙉', 'hear no evil monkey'],
    ['🙊', 'speak no evil monkey'],
  ] },
  { name: 'People', icon: '👋', items: [
    ['👋', 'waving hand hi hello bye'], ['🤚', 'raised back of hand'], ['✋', 'raised hand'],
    ['🖖', 'raised hand with part between middle and ring fingers'], ['👌', 'ok hand ok perfect'], ['🤌', 'pinched fingers'], ['🤏', 'pinching hand'],
    ['🤞', 'hand with index and middle fingers crossed'], ['🤟', 'i love you hand'], ['🤘', 'sign of the horns'], ['🤙', 'call me hand'],
    ['👈', 'white left pointing backhand index'], ['👉', 'white right pointing backhand index'], ['👆', 'white up pointing backhand index'],
    ['👇', 'white down pointing backhand index'], ['👍', 'thumbs up like yes ok good'], ['👎', 'thumbs down dislike no bad'], ['✊', 'raised fist'],
    ['👊', 'fisted hand'], ['🤛', 'left facing fist'], ['🤜', 'right facing fist'], ['👏', 'clapping hands clap congrats well done'],
    ['🙌', 'person raising both hands in celebration hooray thanks'], ['👐', 'open hands'], ['🤲', 'palms up together'],
    ['🤝', 'handshake deal handshake agree'], ['🙏', 'person with folded hands thanks please namaste pray'], ['💅', 'nail polish'],
    ['💪', 'flexed biceps strong'], ['👂', 'ear'], ['👃', 'nose'], ['👀', 'eyes look see watching'], ['🧠', 'brain'], ['👅', 'tongue'], ['👄', 'mouth'],
    ['👶', 'baby'], ['👦', 'boy'], ['👧', 'girl'], ['👨', 'man'], ['👩', 'woman'], ['👴', 'older man'], ['👵', 'older woman'], ['🙍', 'person frowning'],
    ['🙅', 'face with no good gesture'], ['🙆', 'face with ok gesture'], ['💁', 'information desk person'],
    ['🙋', 'happy person raising one hand me raise hand'], ['🙇', 'person bowing deeply'], ['🤦', 'face palm facepalm'], ['🤷', 'shrug dont know idk'],
    ['👮', 'police officer'], ['👷', 'construction worker'], ['🤴', 'prince'], ['👸', 'princess'], ['🎅', 'father christmas christmas santa'],
    ['🏃', 'runner'], ['💃', 'dancer'], ['🕺', 'man dancing'], ['👫', 'man and woman holding hands'], ['👪', 'family'], ['👤', 'bust in silhouette'],
    ['👥', 'busts in silhouette'],
  ] },
  { name: 'Hearts', icon: '❤️', items: [
    ['❤️', 'red heart love'], ['🧡', 'orange heart'], ['💛', 'yellow heart'], ['💚', 'green heart'], ['💙', 'blue heart'], ['💜', 'purple heart'],
    ['🖤', 'black heart'], ['🤍', 'white heart'], ['🤎', 'brown heart'], ['💔', 'broken heart'], ['💕', 'two hearts'], ['💞', 'revolving hearts'],
    ['💓', 'beating heart'], ['💗', 'growing heart'], ['💖', 'sparkling heart'], ['💘', 'heart with arrow'], ['💝', 'heart with ribbon'],
    ['💟', 'heart decoration'], ['💋', 'kiss mark'], ['💯', 'hundred points symbol hundred perfect'], ['💢', 'anger symbol'], ['💥', 'collision symbol'],
    ['💫', 'dizzy symbol'], ['💦', 'splashing sweat symbol'], ['💨', 'dash symbol'], ['💬', 'speech balloon'], ['💭', 'thought balloon'],
    ['💤', 'sleeping symbol'],
  ] },
  { name: 'Nature', icon: '🐶', items: [
    ['🐶', 'dog'], ['🐱', 'cat'], ['🐭', 'mouse'], ['🐹', 'hamster'], ['🐰', 'rabbit'], ['🦊', 'fox'], ['🐻', 'bear'], ['🐼', 'panda'], ['🐨', 'koala'],
    ['🐯', 'tiger'], ['🦁', 'lion'], ['🐮', 'cow'], ['🐷', 'pig'], ['🐸', 'frog'], ['🐵', 'monkey'], ['🐔', 'chicken'], ['🐧', 'penguin'], ['🐦', 'bird'],
    ['🦆', 'duck'], ['🦅', 'eagle'], ['🦉', 'owl'], ['🐺', 'wolf'], ['🐴', 'horse'], ['🦄', 'unicorn'], ['🐝', 'honeybee'], ['🦋', 'butterfly'],
    ['🐌', 'snail'], ['🐢', 'turtle'], ['🐍', 'snake'], ['🐙', 'octopus'], ['🐠', 'tropical fish'], ['🐬', 'dolphin'], ['🐳', 'spouting whale'],
    ['🐘', 'elephant'], ['🐪', 'dromedary camel'], ['🐄', 'cow'], ['🐐', 'goat'], ['🌵', 'cactus'], ['🎄', 'christmas tree christmas'],
    ['🌲', 'evergreen tree'], ['🌳', 'deciduous tree'], ['🌴', 'palm tree'], ['🌱', 'seedling'], ['🌿', 'herb'], ['🍀', 'four leaf clover'],
    ['🍁', 'maple leaf'], ['🌹', 'rose'], ['🌻', 'sunflower'], ['🌸', 'cherry blossom'], ['💐', 'bouquet'], ['🌙', 'crescent moon'], ['🌞', 'sun with'],
    ['🌈', 'rainbow'], ['🔥', 'fire hot lit'], ['💧', 'droplet'], ['🌊', 'water wave'], ['⭐', 'white medium star star'], ['🌟', 'glowing star'],
    ['✨', 'sparkles'], ['⚡', 'high voltage'],
  ] },
  { name: 'Food', icon: '🍏', items: [
    ['🍏', 'green apple'], ['🍎', 'red apple'], ['🍊', 'tangerine'], ['🍋', 'lemon'], ['🍌', 'banana'], ['🍉', 'watermelon'], ['🍇', 'grapes'],
    ['🍓', 'strawberry'], ['🍒', 'cherries'], ['🥭', 'mango'], ['🍍', 'pineapple'], ['🥥', 'coconut'], ['🍅', 'tomato'], ['🥑', 'avocado'],
    ['🌽', 'ear of maize'], ['🥕', 'carrot'], ['🍞', 'bread'], ['🧀', 'cheese wedge'], ['🍳', 'cooking'], ['🍔', 'hamburger'], ['🍟', 'french fries'],
    ['🍕', 'slice of pizza'], ['🌮', 'taco'], ['🍜', 'steaming bowl'], ['🍛', 'curry and rice'], ['🍚', 'cooked rice'], ['🍦', 'soft ice cream'],
    ['🍩', 'doughnut'], ['🍪', 'cookie'], ['🎂', 'birthday cake birthday cake'], ['🍰', 'shortcake'], ['🍫', 'chocolate bar'], ['🍬', 'candy'],
    ['🍿', 'popcorn'], ['☕', 'hot beverage coffee tea chai'], ['🍵', 'teacup without handle tea chai'], ['🥤', 'cup with straw'], ['🍺', 'beer mug'],
    ['🍻', 'clinking beer mugs'], ['🥂', 'clinking glasses'], ['🍷', 'wine glass'],
  ] },
  { name: 'Travel', icon: '🚗', items: [
    ['🚗', 'automobile car auto'], ['🚕', 'taxi'], ['🚙', 'recreational vehicle'], ['🚌', 'bus'], ['🏁', 'chequered flag'], ['🚓', 'police car'],
    ['🚑', 'ambulance'], ['🚒', 'fire engine'], ['🚚', 'delivery truck delivery truck dispatch'], ['🚛', 'articulated lorry'], ['🚜', 'tractor'],
    ['🛵', 'motor scooter'], ['🚲', 'bicycle'], ['🚨', 'police cars revolving light urgent alert'], ['🚦', 'vertical traffic light'],
    ['🚧', 'construction'], ['⛽', 'fuel pump'], ['🚂', 'steam locomotive'], ['🚆', 'train'], ['✈️', 'airplane'], ['🚀', 'rocket'], ['🚁', 'helicopter'],
    ['⛵', 'sailboat'], ['🚢', 'ship'], ['🏠', 'house building'], ['🏢', 'office building'], ['🏭', 'factory'], ['🏥', 'hospital'],
    ['🏪', 'convenience store'], ['🏨', 'hotel'], ['🏖️', 'beach with umbrella'], ['⛰️', 'mountain'], ['🗺️', 'world map'],
    ['🌍', 'earth globe europe africa'], ['⏰', 'alarm clock alarm time late'], ['⌛', 'hourglass'], ['⏳', 'hourglass with flowing sand wait pending'],
    ['🌧️', 'cloud with rain'], ['❄️', 'snowflake'], ['☀️', 'black sun with rays'], ['☔', 'umbrella with rain drops'],
  ] },
  { name: 'Work', icon: '⌚', items: [
    ['⌚', 'watch'], ['📱', 'mobile phone'], ['💻', 'personal computer'], ['🖨️', 'printer'], ['📷', 'camera'], ['🎥', 'movie camera'],
    ['📞', 'telephone receiver call phone'], ['☎️', 'black telephone'], ['🔋', 'battery'], ['🔌', 'electric plug'], ['💡', 'electric light bulb'],
    ['🔦', 'electric torch'], ['💸', 'money with wings money paid refund'], ['💵', 'banknote with dollar'], ['💰', 'money bag money cash payment'],
    ['💳', 'credit card'], ['🧾', 'receipt bill invoice receipt'], ['📈', 'chart with upwards trend'], ['📉', 'chart with downwards trend'],
    ['📊', 'bar chart'], ['📋', 'clipboard'], ['📌', 'pushpin'], ['📍', 'round pushpin'], ['📎', 'paperclip'], ['✂️', 'black scissors'], ['📅', 'calendar'],
    ['📆', 'tear off calendar'], ['📁', 'file folder'], ['📂', 'open file folder'], ['📦', 'package parcel package box order'],
    ['📫', 'closed mailbox with raised flag'], ['📨', 'incoming envelope'], ['📧', 'e mail symbol'], ['✏️', 'pencil'], ['📝', 'memo'],
    ['🔍', 'left pointing magnifying glass'], ['🔒', 'lock'], ['🔓', 'open lock'], ['🔑', 'key'], ['🔨', 'hammer'], ['🔧', 'wrench fix repair spanner'],
    ['🔩', 'nut and bolt'], ['🛠️', 'hammer and wrench fix repair tools'], ['🧰', 'toolbox'], ['🧲', 'magnet'], ['🛒', 'shopping trolley'],
    ['🎁', 'wrapped present'], ['🎈', 'balloon'], ['🎉', 'party popper congrats party celebrate'], ['🎊', 'confetti ball'], ['🏆', 'trophy win winner'],
    ['🥇', 'first place medal'], ['🥈', 'second place medal'], ['🥉', 'third place medal'], ['🏅', 'sports medal'], ['⚽', 'soccer ball'],
    ['🏏', 'cricket bat and ball cricket'], ['🎯', 'direct hit'], ['🎮', 'video game'], ['🎵', 'musical note'], ['🎶', 'multiple musical notes'],
    ['🎤', 'microphone'], ['🔔', 'bell'], ['📣', 'cheering megaphone'], ['📢', 'public address loudspeaker'],
  ] },
  { name: 'Symbols', icon: '✅', items: [
    ['✅', 'white heavy check mark done tick yes ok'], ['✔️', 'heavy check mark done tick'], ['☑️', 'ballot box with check'],
    ['❌', 'cross mark no wrong cancel'], ['❎', 'negative squared cross mark'], ['❓', 'black question mark ornament'],
    ['❗', 'heavy exclamation mark symbol'], ['‼️', 'double exclamation mark'], ['⁉️', 'exclamation question mark'], ['⚠️', 'warning warning alert'],
    ['🚫', 'no entry'], ['⛔', 'no entry'], ['🆗', 'squared ok'], ['🆕', 'squared new'], ['🆓', 'squared free'], ['🆘', 'squared sos'],
    ['🔴', 'large red circle'], ['🟠', 'large orange circle'], ['🟡', 'large yellow circle'], ['🟢', 'large green circle'], ['🔵', 'large blue circle'],
    ['🟣', 'large purple circle'], ['⚫', 'medium black circle'], ['⚪', 'medium white circle'], ['🟥', 'large red square'], ['🟩', 'large green square'],
    ['🟦', 'large blue square'], ['🔺', 'up pointing red triangle'], ['🔻', 'down pointing red triangle'], ['▶️', 'black right pointing triangle'],
    ['⏸️', 'double vertical bar'], ['⏹️', 'black square for stop'], ['⏩', 'black right pointing double triangle'],
    ['⏪', 'black left pointing double triangle'], ['🔁', 'clockwise rightwards and leftwards open circle arrows'],
    ['🔄', 'anticlockwise downwards and upwards open circle arrows'], ['➕', 'heavy plus'], ['➖', 'heavy minus'],
    ['♻️', 'black universal recycling symbol'], ['🔝', 'top with upwards arrow above'], ['🔜', 'soon with rightwards arrow above'], ['👑', 'crown'],
    ['💎', 'gem stone'],
  ] },
];

/** Emoji whose words match every word typed ("red car"), best matches (a word starting with it) first. */
export function searchEmoji(term: string, max = 80): string[] {
  const words = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const g of EMOJI_GROUPS) {
    for (const [e, w] of g.items) {
      const tokens = w.split(' ');
      if (words.every((x) => tokens.some((t) => t.startsWith(x)))) starts.push(e);
      else if (words.every((x) => w.includes(x))) contains.push(e);
    }
  }
  return [...starts, ...contains].slice(0, max);
}

/** The emoji just used moves to the front; at most `max` are remembered. */
export const withRecent = (list: readonly string[], emoji: string, max = 24): string[] => [emoji, ...list.filter((e) => e !== emoji)].slice(0, max);
