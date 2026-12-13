import type { WritingStyle } from '../settings/style';
import type { SuggestionCategory } from '../suggestions/model';

export type StyleRule = {
  pattern: RegExp;
  /** Replacement text, where `$1` refers to a captured group. */
  replace: string | ((match: RegExpMatchArray) => string | undefined);
  category: SuggestionCategory;
  reason: string;
  /** Styles this rule belongs to. Rules without a list apply to every style. */
  styles?: readonly WritingStyle[];
  /** Capitalize the replacement because it now starts the sentence. */
  sentence?: boolean;
};

const formal = ['professional', 'academic'] as const;
const tight = ['professional', 'academic', 'concise'] as const;

function phrase(source: string) {
  return new RegExp(
    `(?<![\\p{L}\\p{N}'’-])(?:${source})(?![\\p{L}\\p{N}'’-])`,
    'giu',
  );
}

function group(
  category: SuggestionCategory,
  reason: string,
  entries: readonly (readonly [string, StyleRule['replace']])[],
  styles?: StyleRule['styles'],
): StyleRule[] {
  return entries.map(([source, replace]) => ({
    pattern: phrase(source),
    replace,
    category,
    reason,
    styles,
  }));
}

const determiner =
  '(?:the|a|an|my|your|our|his|her|their|this|that|it|we|you|i|he|she|they|there|or|to)';

const mistakes: StyleRule[] = [
  ...group('grammar', 'Use “have” after this verb.', [
    ["(could|should|would|must|might)(n['’]t)? of(?= (?!course))", '$1$2 have'],
  ]),
  ...group(
    'spelling',
    '“Whether” introduces a choice. “Weather” is rain or sun.',
    [
      [
        `(?<=(?:know|wonder|wondering|ask|asked|see|check|decide|decided|unsure|sure|matter) )(?:weather|wether)(?= ${determiner} )`,
        'whether',
      ],
    ],
  ),
  ...group('spelling', '“You’re” is short for “you are”.', [
    ['your(?= welcome(?:[.!,]|$))', "you're"],
    [
      'your(?= (?:going|doing|being|getting|looking|coming|trying|making) (?:to|a|an|the|so|very|too|great|well|for) )',
      "you're",
    ],
  ]),
  ...group('spelling', '“It’s” is short for “it is” or “it has”.', [
    [
      'its(?= (?:been|not|going to|a|an|important|possible|likely|better|worth|okay|ok|fine|time to) )',
      "it's",
    ],
  ]),
  ...group(
    'spelling',
    '“There” introduces something. “Their” shows ownership.',
    [
      [
        "their(?= (?:is|are|was|were|will be|has been|have been|isn['’]t|aren['’]t) )",
        'there',
      ],
    ],
  ),
  ...group('spelling', '“They’re” is short for “they are”.', [
    [
      '(?:their|there)(?= (?:going|coming|trying|working|getting|planning|waiting) (?:to|on|for) )',
      "they're",
    ],
  ]),
  ...group('spelling', '“Their” shows ownership.', [
    ['there(?= (?:own|respective) \\p{L})', 'their'],
  ]),
  ...group('grammar', 'Use “than” in comparisons.', [
    [
      '(more|less|better|worse|rather|fewer|greater|higher|lower|faster|slower|bigger|smaller|larger|longer|shorter|older|younger|earlier|later|easier|harder|cheaper) then(?= (?:the|a|an|my|your|our|his|her|their|this|that|it|i|you|we|they|me|him|us|them|ever|before|expected|usual|just|\\p{N}))',
      '$1 than',
    ],
  ]),
  ...group('spelling', 'This is the standard form.', [
    ['alot', 'a lot'],
    ['adress(es|ed|ing)?', 'address$1'],
    ['publically', 'publicly'],
    ['untill', 'until'],
    ['irregardless', 'regardless'],
    ['for all intensive purposes', 'for all intents and purposes'],
    ['one in the same', 'one and the same'],
    ['case and point', 'case in point'],
    ['suppose to', 'supposed to'],
    ['use to (?=be|have|do|go|work|live)', 'used to '],
    ['i could care less', "I couldn't care less"],
  ]),
  {
    pattern: /(?<=\b(?:a|p)\.m)\.\.(?=\s|$)/giu,
    replace: '.',
    category: 'punctuation',
    reason: 'The abbreviation’s period also ends the sentence.',
  },
  {
    pattern: /(?<=\p{L}),,+(?=\s)/gu,
    replace: ',',
    category: 'punctuation',
    reason: 'One comma is enough.',
  },
];

const wordiness = group('clarity', 'A shorter phrase says the same thing.', [
  ['in order to', 'to'],
  ['so as to', 'to'],
  ['at this point in time', 'currently'],
  ['at the present time', 'currently'],
  ['at the present moment', 'currently'],
  ['in this day and age', 'today'],
  [
    '(?:due to|owing to|in light of|in view of|on account of) the fact that',
    'because',
  ],
  ['for the (?:simple )?reason that', 'because'],
  [
    '(?:despite|in spite of|regardless of|notwithstanding) the fact that',
    'although',
  ],
  ['in the event (?:that|of a situation where)', 'if'],
  ['in cases where', 'when'],
  ['until such time as', 'until'],
  ['for the purpose of', 'for'],
  ['in the near future', 'soon'],
  ['in close proximity to', 'near'],
  ['during the course of', 'during'],
  ['in the course of', 'during'],
  ['on (?:a|an) (daily|weekly|monthly|yearly|hourly) basis', '$1'],
  ['on a regular basis', 'regularly'],
  ['on a frequent basis', 'often'],
  ['in a timely (?:manner|fashion)', 'promptly'],
  [
    'in an? (quick|careful|efficient|effective|clear|safe|proper|consistent|similar) (?:manner|fashion|way)',
    '$1ly',
  ],
  ['a large number of', 'many'],
  [
    'the (?:vast )?majority of(?= (?:the|my|your|our|his|her|their|its|these|those|this|that) )',
    'most of',
  ],
  ['a small number of', 'a few'],
  ['the (?:vast )?majority of', 'most'],
  ['(?:has|have) the ability to', 'can'],
  ['(?:has|have) the capacity to', 'can'],
  ['is in need of', 'needs'],
  ['are in need of', 'need'],
  ['make a decision', 'decide'],
  ['made a decision', 'decided'],
  ['making a decision', 'deciding'],
  ['make an attempt to', 'try to'],
  ['made an attempt to', 'tried to'],
  ['give consideration to', 'consider'],
  ['gave consideration to', 'considered'],
  ['take into consideration', 'consider'],
  ['took into consideration', 'considered'],
  ['came to the conclusion that', 'concluded that'],
  ['come to the conclusion that', 'conclude that'],
  ['reach an agreement', 'agree'],
  ['reached an agreement', 'agreed'],
  ['provide assistance to', 'help'],
  ['provided assistance to', 'helped'],
  ['provide(s?) a description of', 'describe$1'],
  ['conduct an investigation (?:of|into)', 'investigate'],
  ['perform an analysis of', 'study'],
  ['with the exception of', 'except'],
  [
    'a (?:time )?period of(?= (?:\\p{N}+|one|two|three|four|five|six|seven|eight|nine|ten|several|many) )',
    '',
  ],
  ['(?:is|are) in the process of', (match) => match[0].split(' ')[0]!],
  ['(?:available )?options to choose from', 'options'],
  ['in my (?:personal )?opinion,? i think', 'I think'],
  ['the reason why', 'the reason'],
  ['the reason is because', 'the reason is that'],
  ['as a result of the fact that', 'because'],
  ['in terms of the fact that', 'because'],
  ['free of charge', 'free'],
]);

const redundancy = group(
  'clarity',
  'One of these words already covers the other.',
  [
    ['each and every', 'every'],
    ['first and foremost', 'first'],
    ['any and all', 'all'],
    ['end result', 'result'],
    ['final outcome', 'outcome'],
    ['past history', 'history'],
    ['past experience', 'experience'],
    ['future plans', 'plans'],
    ['advance planning', 'planning'],
    ['advance warning', 'warning'],
    ['added bonus', 'bonus'],
    ['free gift', 'gift'],
    ['close proximity', 'proximity'],
    ['basic fundamentals', 'fundamentals'],
    [
      '(?:completely|totally) (eliminate[ds]?|destroy(?:s|ed)?|full|finished|unique)',
      '$1',
    ],
    ['(?:absolutely|very) (essential|unique|necessary)', '$1'],
    ['repeat again', 'repeat'],
    ['(return|returned|revert|reverted|refer|referred) back', '$1'],
    [
      '(collaborate|collaborated|join|joined|merge|merged|combine|combined) together',
      '$1',
    ],
    ['(atm) machine', '$1'],
    ['(pin) number', '$1'],
    ['(?:still remains)', 'remains'],
    ['unexpected surprise', 'surprise'],
    ['brief summary', 'summary'],
  ],
);

const openings: StyleRule[] = [
  'i am writing to (?:let you know|inform you|tell you) that',
  "i(?:['’]m| am) (?:just )?reaching out to (?:let you know|inform you) that",
  'please be (?:advised|informed|aware) that',
  'it is important to (?:note|remember|mention) that',
  'it should be noted that',
  'it is worth (?:noting|mentioning) that',
  'needless to say,?',
  'as a matter of fact,?',
].map((source) => ({
  pattern: phrase(`${source}(?= \\p{L})`),
  replace: '',
  category: 'clarity',
  reason: 'Start with the point itself.',
  sentence: true,
}));

const plainWords = group(
  'clarity',
  'A simpler word reads more easily.',
  [
    ['utilize', 'use'],
    ['utilizes', 'uses'],
    ['utilized', 'used'],
    ['utilizing', 'using'],
    ['utilise', 'use'],
    ['utilised', 'used'],
    ['utilising', 'using'],
    ['prior to', 'before'],
    ['subsequent to', 'after'],
    ['(?:with|in) regards? to', 'about'],
    ['with respect to', 'about'],
  ],
  ['natural', 'professional', 'friendly', 'concise'],
);

const filler = group(
  'clarity',
  'This filler doesn’t add meaning.',
  [
    ['i just (want|wanted|need|needed) to', 'I $1 to'],
    ['(?:basically|essentially|literally|honestly),? ', ''],
    ["for what it['’]s worth, ", ''],
    ['at the end of the day, ', ''],
    ['to be honest, ', ''],
    ['kind of (?=like|want|feel|think|need|hard|difficult|slow|confusing)', ''],
    ['sort of (?=like|want|feel|think|need|hard|difficult|slow|confusing)', ''],
  ],
  tight,
);

const intensifiers = group(
  'engagement',
  'One strong word beats “very”.',
  [
    ['very (?:important|crucial)', 'essential'],
    ['(?:very|really) good', 'excellent'],
    ['(?:very|really) bad', 'poor'],
    ['(?:very|really) big', 'substantial'],
    ['(?:very|really) small', 'minimal'],
    ['(?:very|really) hard', 'difficult'],
    ['(?:very|really) happy', 'delighted'],
    ['(?:very|really) tired', 'exhausted'],
    ['(?:very|really) clear', 'evident'],
    ['(?:very|really) fast', 'rapid'],
    ['(?:very|really) interesting', 'compelling'],
    ['(?:very|really) different', 'distinct'],
  ],
  tight,
);

const slang = group(
  'delivery',
  'A standard phrase fits this writing style.',
  [
    ['gonna', 'going to'],
    ['wanna', 'want to'],
    ["(?<!['’]ve |['’]s )gotta", 'have to'],
    ['kinda|sorta', 'somewhat'],
    ['(?:cuz|cos|bc)', 'because'],
    ['thx', 'thank you'],
    ['pls|plz', 'please'],
    ['u(?![.\\p{Lu}])', 'you'],
    ['ur', 'your'],
    ['btw', 'by the way'],
    ['asap', 'as soon as possible'],
    ['yeah|yep|yup', 'yes'],
    ['nope|nah', 'no'],
    ['tons of|loads of|lots of', 'many'],
    ['a bunch of', 'several'],
    ['no worries', 'no problem'],
    ['get rid of', 'remove'],
    ['figure out', 'determine'],
    [
      'mess(?:ed)? up',
      (match) => (/ed/iu.test(match[0]) ? 'mishandled' : 'mishandle'),
    ],
  ],
  formal,
);

const contractions = group(
  'delivery',
  'Academic writing usually avoids contractions.',
  [
    ["can['’]t", 'cannot'],
    ["won['’]t", 'will not'],
    ["shan['’]t", 'shall not'],
    [
      "(is|are|was|were|do|does|did|has|have|had|could|should|would|must|need)n['’]t",
      '$1 not',
    ],
    ["(i)['’]m", '$1 am'],
    ["(you|we|they)['’]re", '$1 are'],
    ["(i|you|we|they)['’]ve", '$1 have'],
    ["(i|you|he|she|it|we|they)['’]ll", '$1 will'],
    [
      "(it|that|there|he|she|what)['’]s(?= (?:been|got|had|become|taken|made|gone))",
      '$1 has',
    ],
    ["(it|that|there|he|she|what)['’]s", '$1 is'],
    ["let['’]s", 'let us'],
  ],
  ['academic'],
);

const warmth = group(
  'delivery',
  'This sounds more natural in friendly writing.',
  [
    ['please do not hesitate to', 'feel free to'],
    ['do not hesitate to', 'feel free to'],
    ['i would like to', "I'd like to"],
    ['i would appreciate it if you could', 'could you'],
    ['please find attached', "I've attached"],
    ['as per your request', 'as you asked'],
    ['at your earliest convenience', 'when you get a chance'],
    ['regarding', 'about'],
    ['commence', 'start'],
    ['inquire', 'ask'],
    ['(to|will|can|could|should) purchase', '$1 buy'],
    ['therefore,', 'so'],
    ['dear sir or madam', 'hello'],
  ],
  ['friendly'],
);

const emphasis: StyleRule[] = [
  {
    pattern: /!{2,}/gu,
    replace: '!',
    category: 'tone',
    reason: 'One exclamation mark keeps the emphasis and sounds calmer.',
    styles: formal,
  },
];

export const styleRules: readonly StyleRule[] = [
  ...mistakes,
  ...openings,
  ...wordiness,
  ...redundancy,
  ...plainWords,
  ...filler,
  ...intensifiers,
  ...slang,
  ...contractions,
  ...warmth,
  ...emphasis,
];
