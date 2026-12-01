import type { LibraryFolder, LibrarySong, RecentlyOpenedRecord } from '../shared/types';

export const BULK_DEFAULT_FOLDERS: LibraryFolder[] = [
  // Chords Folders (3 distinct folders)
  {
    id: 'f-cat-worship',
    name: 'Worship & Praise',
    parent_id: null,
    themeId: 'worship',
    manualOrder: 1,
    mode: 'chords',
    updatedAt: 'Recently',
  },
  {
    id: 'f-cat-malayalam',
    name: 'Malayalam Devotionals',
    parent_id: null,
    themeId: 'malayalam',
    manualOrder: 2,
    mode: 'chords',
    updatedAt: 'Recently',
  },
  {
    id: 'f-cat-choir',
    name: 'Sunday Choir & Youth',
    parent_id: null,
    themeId: 'band',
    manualOrder: 3,
    mode: 'chords',
    updatedAt: 'Recently',
  },
  // Lyrics Folders (3 distinct folders)
  {
    id: 'f-cat-ly-worship',
    name: 'Worship & Praise',
    parent_id: null,
    themeId: 'worship',
    manualOrder: 1,
    mode: 'lyrics',
    updatedAt: 'Recently',
  },
  {
    id: 'f-cat-ly-malayalam',
    name: 'Malayalam Devotionals',
    parent_id: null,
    themeId: 'malayalam',
    manualOrder: 2,
    mode: 'lyrics',
    updatedAt: 'Recently',
  },
  {
    id: 'f-cat-ly-choir',
    name: 'Sunday Choir & Youth',
    parent_id: null,
    themeId: 'band',
    manualOrder: 3,
    mode: 'lyrics',
    updatedAt: 'Recently',
  },
];

export const BULK_DEFAULT_SONGS: LibrarySong[] = [
  // ==========================================
  // CHORD CHARTS (9 Songs across 3 folders)
  // ==========================================
  {
    id: 's-bulk-way-maker',
    folder_id: 'f-cat-worship',
    title: 'Way Maker',
    key: 'G',
    bpm: '68',
    timeSignature: '4/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'G',
      bpm: '68',
      timeSignature: '4/4',
      text: `[Intro]
|| C . . . | G . . . | D . . . | Em . . . ||

[Verse 1]
|| C . . . | G . . . |
You are here, moving in our midst
|| D . . . | Em . . . ||
I worship You, I worship You
|| C . . . | G . . . |
You are here, working in this place
|| D . . . | Em . . . ||
I worship You, I worship You

[Chorus]
|| C . . . | G . . . |
Way Maker, Miracle Worker, Promise Keeper
|| D . . . | Em . . . ||
Light in the darkness, my God, that is who You are

[Bridge]
|| C . . . | G . . . |
Even when I don't see it, You're working
|| D . . . | Em . . . ||
Even when I don't feel it, You're working`,
    },
  },
  {
    id: 's-bulk-10000-reasons',
    folder_id: 'f-cat-worship',
    title: '10,000 Reasons (Bless the Lord)',
    key: 'C',
    bpm: '72',
    timeSignature: '4/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'C',
      bpm: '72',
      timeSignature: '4/4',
      text: `[Chorus]
|| F . . . | C . . . | G . . . | Am . . . ||
Bless the Lord O my soul, O my soul, worship His holy name
|| F . . . | Am . . . | F . G . | C . . . ||
Sing like never before, O my soul, I'll worship Your holy name

[Verse 1]
|| F . . . | C . . . | G . . . | Am . . . ||
The sun comes up, it's a new day dawning
|| F . . . | C . . . | G . . . | Am . . . ||
It's time to sing Your song again
|| F . . . | C . . . | G . . . | Am . . . ||
Whatever may pass and whatever lies before me
|| F . . . | C . . . | G . . . | C . . . ||
Let me be singing when the evening comes`,
    },
  },
  {
    id: 's-bulk-goodness-of-god',
    folder_id: 'f-cat-worship',
    title: 'Goodness of God',
    key: 'G',
    bpm: '70',
    timeSignature: '4/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'G',
      bpm: '70',
      timeSignature: '4/4',
      text: `[Intro]
|| G . . . | C . . . | G . . . | D . . . ||

[Verse 1]
|| G . . . | C . . . |
I love You Lord, for Your mercy never fails me
|| D . . . | Em . . . ||
All my days, I've been held in Your hands
|| C . . . | G . . . |
From the moment that I wake up until I lay my head
|| D . . . | Em . . . | C . D . | G . . . ||
I will sing of the goodness of God

[Chorus]
|| C . . . | G . . . |
All my life You have been faithful
|| C . . . | G . D . |
All my life You have been so, so good
|| C . . . | G . Em . |
With every breath that I am able
|| C . D . | G . . . ||
I will sing of the goodness of God`,
    },
  },
  {
    id: 's-bulk-malagha-vrindham',
    folder_id: 'f-cat-malayalam',
    title: 'Malagha Vrindham (മാലാഖ വൃന്ദം)',
    key: 'C',
    bpm: '120',
    timeSignature: '3/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'C',
      bpm: '120',
      timeSignature: '3/4',
      text: `[Intro]
|| C . . | F . . | G . . | C . . ||

[Pallavi]
|| C . . | F . . | G . . | C . . ||
Malagha vrindhangal paadunnu vinnil
|| Am . . | Dm . . | G . . | C . . ||
Rajadhi rajavinnu janmameduthu

[Anupallavi]
|| C . . | Em . . | F . . | G . . ||
Bethlehem pullkkootil unniyay pirannu
|| F . . | G . . | C . . | C . . ||
Loka rakshakanai vannu pirannu`,
    },
  },
  {
    id: 's-bulk-athishayamaya',
    folder_id: 'f-cat-malayalam',
    title: 'Athishayamaya Sneham',
    key: 'Dm',
    bpm: '85',
    timeSignature: '4/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'Dm',
      bpm: '85',
      timeSignature: '4/4',
      text: `[Intro]
|| Dm . . . | Gm . . . | C . . . | F . . . | A7 . . . ||

[Pallavi]
|| Dm . . . | Gm . . . |
Athishayamaya sneham ethra aashcharyamayithu
|| C . . . | F . . . | A7 . . . ||
Ente paapangal pokkan Yeshudevaney thonni

[Charanam]
|| Dm . . . | Bb . . . |
Kalvari kunninte meley chorinjoru rudhirathaal
|| C . . . | A7 . . . | Dm . . . ||
Nithya jeevan enikkay nalkiyente priyane`,
    },
  },
  {
    id: 's-bulk-ente-daivam',
    folder_id: 'f-cat-malayalam',
    title: 'Ente Daivam Swargathil',
    key: 'Em',
    bpm: '76',
    timeSignature: '4/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'Em',
      bpm: '76',
      timeSignature: '4/4',
      text: `[Intro]
|| Em . . . | C . . . | D . . . | Bm . . . ||

[Pallavi]
|| Em . . . | C . . . |
Ente Daivam swargathil vaazhunnu
|| D . . . | Em . . . ||
Avanente aavashyangal ellaam ariyukayum cheyyunnu

[Charanam]
|| G . . . | D . . . |
Kaakka paravakale pottunna naadhan
|| C . . . | Bm . . . | Em . . . ||
Enne orikkalum kaivedikayilla`,
    },
  },
  {
    id: 's-bulk-how-great-thou-art',
    folder_id: 'f-cat-choir',
    title: 'How Great Thou Art',
    key: 'A',
    bpm: '78',
    timeSignature: '4/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'A',
      bpm: '78',
      timeSignature: '4/4',
      text: `[Verse 1]
|| A . . . | D . . . |
O Lord my God, when I in awesome wonder
|| A . . . | E . A . ||
Consider all the worlds Thy hands have made
|| A . . . | D . . . |
I see the stars, I hear the rolling thunder
|| A . . . | E . A . ||
Thy power throughout the universe displayed

[Chorus]
|| A . . . | D . . . |
Then sings my soul, my Savior God, to Thee
|| A . . . | E . . . ||
How great Thou art, how great Thou art
|| A . . . | D . . . |
Then sings my soul, my Savior God, to Thee
|| A . E . | A . . . ||
How great Thou art, how great Thou art`,
    },
  },
  {
    id: 's-bulk-amazing-grace',
    folder_id: 'f-cat-choir',
    title: 'Amazing Grace',
    key: 'G',
    bpm: '75',
    timeSignature: '3/4',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'G',
      bpm: '75',
      timeSignature: '3/4',
      text: `[Verse 1]
|| G . . | G7 . . | C . . | G . . ||
Amazing grace how sweet the sound
|| G . . | Em . . | D . . | D7 . . ||
That saved a wretch like me
|| G . . | G7 . . | C . . | G . . ||
I once was lost but now I'm found
|| Em . . | D . . | G . . | G . . ||
Was blind but now I see

[Verse 2]
|| G . . | G7 . . | C . . | G . . ||
'Twas grace that taught my heart to fear
|| G . . | Em . . | D . . | D7 . . ||
And grace my fears relieved`,
    },
  },
  {
    id: 's-bulk-reckless-love',
    folder_id: 'f-cat-choir',
    title: 'Reckless Love',
    key: 'F#m',
    bpm: '68',
    timeSignature: '6/8',
    mode: 'chords',
    revision: 1,
    updatedAt: 'Recently',
    content: {
      schemaVersion: 1,
      key: 'F#m',
      bpm: '68',
      timeSignature: '6/8',
      text: `[Intro]
|| F#m . . . . . | E . . . . . | D . . . . . | A . . . . . ||

[Verse 1]
|| F#m . . . . . | E . . . . . | D . . . . . |
Before I spoke a word, You were singing over me
|| F#m . . . . . | E . . . . . | D . . . . . |
You have been so, so good to me

[Chorus]
|| F#m . . . . . | E . . . . . | D . . . . . | A . . . . . ||
Oh, the overwhelming, never-ending, reckless love of God
|| F#m . . . . . | E . . . . . | D . . . . . | A . . . . . ||
Oh, it chases me down, fights 'til I'm found, leaves the ninety-nine`,
    },
  },

  // ==========================================
  // LYRICS SHEETS (9 Songs across 3 folders)
  // ==========================================
  {
    id: 's-bulk-ly-way-maker',
    folder_id: 'f-cat-ly-worship',
    title: 'Way Maker',
    key: 'G',
    bpm: '68',
    timeSignature: '4/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Intro]
(Instrumental build-up)

[Verse 1]
You are here, moving in our midst
I worship You, I worship You
You are here, working in this place
I worship You, I worship You

[Chorus]
Way Maker, Miracle Worker, Promise Keeper
Light in the darkness, my God, that is who You are
Way Maker, Miracle Worker, Promise Keeper
Light in the darkness, my God, that is who You are

[Verse 2]
You are here, touching every heart
I worship You, I worship You
You are here, healing every heart
I worship You, I worship You

[Bridge]
Even when I don't see it, You're working
Even when I don't feel it, You're working
You never stop, You never stop working
You never stop, You never stop working

[Outro]
That is who You are
That is who You are
My God, that is who You are`,
  },
  {
    id: 's-bulk-ly-10000-reasons',
    folder_id: 'f-cat-ly-worship',
    title: '10,000 Reasons (Bless the Lord)',
    key: 'C',
    bpm: '72',
    timeSignature: '4/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Chorus]
Bless the Lord O my soul, O my soul
Worship His holy name
Sing like never before, O my soul
I'll worship Your holy name

[Verse 1]
The sun comes up, it's a new day dawning
It's time to sing Your song again
Whatever may pass and whatever lies before me
Let me be singing when the evening comes

[Chorus]
Bless the Lord O my soul, O my soul
Worship His holy name
Sing like never before, O my soul
I'll worship Your holy name

[Verse 2]
You're rich in love and You're slow to anger
Your name is great and Your heart is kind
For all Your goodness I will keep on singing
Ten thousand reasons for my heart to find

[Bridge]
And on that day when my strength is failing
The end draws near and my time has come
Still my soul will sing Your praise unending
Ten thousand years and then forevermore`,
  },
  {
    id: 's-bulk-ly-goodness-of-god',
    folder_id: 'f-cat-ly-worship',
    title: 'Goodness of God',
    key: 'G',
    bpm: '70',
    timeSignature: '4/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Verse 1]
I love You Lord, for Your mercy never fails me
All my days, I've been held in Your hands
From the moment that I wake up until I lay my head
I will sing of the goodness of God

[Chorus]
All my life You have been faithful
All my life You have been so, so good
With every breath that I am able
I will sing of the goodness of God

[Verse 2]
I love Your voice, You have led me through the fire
In darkest night, You are close like no other
I've known You as a father, I've known You as a friend
I have lived in the goodness of God

[Bridge]
Your goodness is running after, it's running after me
Your goodness is running after, it's running after me
With my life laid down, I'm surrendered now, I give You everything
Your goodness is running after, it's running after me`,
  },
  {
    id: 's-bulk-ly-malagha-vrindham',
    folder_id: 'f-cat-ly-malayalam',
    title: 'Malagha Vrindham (മാലാഖ വൃന്ദം)',
    key: 'C',
    bpm: '120',
    timeSignature: '3/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Intro]
(Joyful Christmas bells and chimes)

[Pallavi]
മാലാഖ വൃന്ദങ്ങൾ പാടുന്നു വിണ്ണിൽ
രാജാധി രാജാവിന്നു ജന്മമെടുത്തു
ആമോദമായ് വാനിൽ ദൂതന്മാർ പാടി
ഭൂവിൽ സമാധാനം മാനവർക്കേകി

[Anupallavi]
ബേത്‌ലഹേം പുൽക്കൂട്ടിൽ ഉണ്ണിയായ് പിറന്നു
ലോക രക്ഷകനായ് വന്നു പിറന്നു
ആട്ടിടയന്മാരും കാഴ്ച്ചകളേകി
താരാപഥങ്ങളിൽ വെണ്മ വിടർന്നു

[Charanam]
സ്വർഗ്ഗീയ ശാന്തി തൻ പൊൻ കിരണങ്ങൾ
മർത്ത്യന്റെ ഉള്ളിൽ പ്രകാശം പരത്തി
വാഴ്ത്താം പുകഴ്ത്താം ഈ പുണ്യദിനം
ഉണ്ണിയേശുവിനായ് പാടാം കീർത്തനം`,
  },
  {
    id: 's-bulk-ly-athishayamaya',
    folder_id: 'f-cat-ly-malayalam',
    title: 'Athishayamaya Sneham',
    key: 'Dm',
    bpm: '85',
    timeSignature: '4/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Intro]
(Violin & flute meditation)

[Pallavi]
അതിശയമായ സ്നേഹം എത്ര ആശ്ചര്യമായിതു
എന്റെ പാപങ്ങൾ പോക്കാൻ യേശുദേവനെയ് തോന്നി
എന്നുമെൻ സ്നേഹിതനായ് കൂടെയുണ്ടവൻ
തൻ ജീവനേകി എന്നെ വീണ്ടെടുത്തവൻ

[Charanam 1]
കാൽവരി കുന്നിന്റെ മേലെ ചൊരിഞ്ഞൊരു രുധിരത്താൽ
നിത്യ ജീവൻ എനിക്കായ് നൽകിയെന്റെ പ്രിയനെ
മരണത്തെ തോൽപ്പിച്ച പുനരുത്ഥാനത്താൽ
പ്രത്യാശ തന്നെന്നിൽ ജീവിക്കുമിന്നും

[Charanam 2]
ലോകവും മായയും മാറിപ്പോയെന്നാലും
മാറാത്ത നാഥന്റെ സ്നേഹം മതിയെനിക്ക്
സ്തുതികൾ അർപ്പിക്കാം ആയുഷ്കാലമെല്ലാം
ആ നാമമേശുവേ വാഴ്ത്തുന്നു ഞാൻ`,
  },
  {
    id: 's-bulk-ly-ente-daivam',
    folder_id: 'f-cat-ly-malayalam',
    title: 'Ente Daivam Swargathil',
    key: 'Em',
    bpm: '76',
    timeSignature: '4/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Intro]
(Acoustic guitar arpeggios)

[Pallavi]
എന്റെ ദൈവം സ്വർഗ്ഗത്തിൽ വാഴുന്നു
അവനെന്റെ ആവശ്യങ്ങൾ എല്ലാം അറിയുകയും ചെയ്യുന്നു
ഭയമില്ലെനിക്കൊരു നാളും ജീവിത്തിൽ
താതന്റെ കരം എന്നെ കാത്തുപാലിക്കും

[Charanam 1]
കാക്ക പറവകളെ പോറ്റുന്ന നാഥൻ
എന്നെ ഒരിക്കലും കൈവെടിയുകയില്ല
കാട്ടുപുഷ്പങ്ങളെ അണിയിക്കും ദൈവം
എന്റെ ഭാരങ്ങളെല്ലാം ചുമന്നുകൊള്ളും

[Charanam 2]
യാക്കോബിൻ ദൈവമെൻ അഭയകേന്ദ്രമാം
സങ്കട നാളുകളിൽ തുണയായി നിൽക്കും
ആഴി തിരമാലകൾ അലറിയടിച്ചാലും
ആശ്വാസ ദായകനായ് കൂടെ വസിക്കും`,
  },
  {
    id: 's-bulk-ly-how-great-thou-art',
    folder_id: 'f-cat-ly-choir',
    title: 'How Great Thou Art',
    key: 'A',
    bpm: '78',
    timeSignature: '4/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Verse 1]
O Lord my God, when I in awesome wonder
Consider all the worlds Thy hands have made
I see the stars, I hear the rolling thunder
Thy power throughout the universe displayed

[Chorus]
Then sings my soul, my Savior God, to Thee
How great Thou art, how great Thou art
Then sings my soul, my Savior God, to Thee
How great Thou art, how great Thou art

[Verse 2]
When through the woods and forest glades I wander
And hear the birds sing sweetly in the trees
When I look down from lofty mountain grandeur
And hear the brook and feel the gentle breeze

[Chorus]
Then sings my soul, my Savior God, to Thee
How great Thou art, how great Thou art
Then sings my soul, my Savior God, to Thee
How great Thou art, how great Thou art

[Verse 3]
And when I think that God, His Son not sparing
Sent Him to die, I scarce can take it in
That on the cross, my burden gladly bearing
He bled and died to take away my sin`,
  },
  {
    id: 's-bulk-ly-amazing-grace',
    folder_id: 'f-cat-ly-choir',
    title: 'Amazing Grace',
    key: 'G',
    bpm: '75',
    timeSignature: '3/4',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Verse 1]
Amazing grace how sweet the sound
That saved a wretch like me
I once was lost, but now I'm found
Was blind, but now I see

[Verse 2]
'Twas grace that taught my heart to fear
And grace my fears relieved
How precious did that grace appear
The hour I first believed

[Verse 3]
Through many dangers, toils and snares
I have already come
'Tis grace hath brought me safe thus far
And grace will lead me home

[Verse 4]
When we've been there ten thousand years
Bright shining as the sun
We've no less days to sing God's praise
Than when we first begun`,
  },
  {
    id: 's-bulk-ly-reckless-love',
    folder_id: 'f-cat-ly-choir',
    title: 'Reckless Love',
    key: 'F#m',
    bpm: '68',
    timeSignature: '6/8',
    mode: 'lyrics',
    revision: 1,
    updatedAt: 'Recently',
    lyrics: `[Intro]
(Synth pads and swells)

[Verse 1]
Before I spoke a word, You were singing over me
You have been so, so good to me
Before I took a breath, You breathed Your life in me
You have been so, so kind to me

[Chorus]
Oh, the overwhelming, never-ending, reckless love of God
Oh, it chases me down, fights 'til I'm found, leaves the ninety-nine
I couldn't earn it, and I don't deserve it, still, You give Yourself away
Oh, the overwhelming, never-ending, reckless love of God

[Verse 2]
When I was Your foe, still Your love fought for me
You have been so, so good to me
When I felt no worth, You paid it all for me
You have been so, so kind to me

[Bridge]
There's no shadow You won't light up
Mountain You won't climb up, coming after me
There's no wall You won't kick down
Lie You won't tear down, coming after me`,
  },
];

export const BULK_DEFAULT_RECENTLY_OPENED_CHORDS: RecentlyOpenedRecord[] = [
  {
    songId: 's-bulk-way-maker',
    title: 'Way Maker',
    key: 'G',
    bpm: '68',
    openedAt: Date.now() - 1000 * 60 * 30,
    mode: 'chords',
  },
  {
    songId: 's-bulk-10000-reasons',
    title: '10,000 Reasons (Bless the Lord)',
    key: 'C',
    bpm: '72',
    openedAt: Date.now() - 1000 * 60 * 60 * 2,
    mode: 'chords',
  },
  {
    songId: 's-bulk-malagha-vrindham',
    title: 'Malagha Vrindham (മാലാഖ വൃന്ദം)',
    key: 'C',
    bpm: '120',
    openedAt: Date.now() - 1000 * 60 * 60 * 5,
    mode: 'chords',
  },
];

export const BULK_DEFAULT_RECENTLY_OPENED_LYRICS: RecentlyOpenedRecord[] = [
  {
    songId: 's-bulk-ly-way-maker',
    title: 'Way Maker',
    key: '',
    bpm: '',
    openedAt: Date.now() - 1000 * 60 * 30,
    mode: 'lyrics',
  },
  {
    songId: 's-bulk-ly-malagha-vrindham',
    title: 'Malagha Vrindham (മാലാഖ വൃന്ദം)',
    key: '',
    bpm: '',
    openedAt: Date.now() - 1000 * 60 * 60 * 2,
    mode: 'lyrics',
  },
  {
    songId: 's-bulk-ly-how-great-thou-art',
    title: 'How Great Thou Art',
    key: '',
    bpm: '',
    openedAt: Date.now() - 1000 * 60 * 60 * 5,
    mode: 'lyrics',
  },
];
