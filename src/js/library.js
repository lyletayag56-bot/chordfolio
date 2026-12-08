// The starter library: hymns, carols and folk songs whose words and tunes are in the public domain,
// with guitar-friendly chord charts. Plus three sample sets dated from today.

const song = (id, meta, content) => ({
  id,
  title: meta.title,
  artist: meta.artist,
  key: meta.key,
  time: meta.time || '',
  tempo: meta.tempo || null,
  capo: 0,
  transpose: 0,
  tags: meta.tags || [],
  copyright: 'Public domain',
  notes: meta.notes || '',
  content: content.trim(),
  createdAt: 0,
  updatedAt: 0,
});

export const BUILTIN_SONGS = [
  song('pd-amazing-grace', { title: 'Amazing Grace', artist: 'John Newton', key: 'G', time: '3/4', tempo: 72, tags: ['Hymn'] }, `
{start_of_verse: Verse 1}
A[G]mazing [G7]grace! How [C]sweet the [G]sound
That [G]saved a [Em]wretch like [D]me!
I [G]once was [G7]lost, but [C]now am [G]found;
Was [Em]blind, but [D]now I [G]see.
{end_of_verse}

{start_of_verse: Verse 2}
'Twas [G]grace that [G7]taught my [C]heart to [G]fear,
And [G]grace my [Em]fears re[D]lieved;
How [G]precious [G7]did that [C]grace ap[G]pear
The [Em]hour I [D]first be[G]lieved!
{end_of_verse}

{start_of_verse: Verse 3}
Through [G]many [G7]dangers, [C]toils and [G]snares,
I [G]have al[Em]ready [D]come;
'Tis [G]grace hath [G7]brought me [C]safe thus [G]far,
And [Em]grace will [D]lead me [G]home.
{end_of_verse}

{start_of_verse: Verse 4}
The [G]Lord has [G7]promised [C]good to [G]me,
His [G]word my [Em]hope se[D]cures;
He [G]will my [G7]shield and [C]portion [G]be,
As [Em]long as [D]life en[G]dures.
{end_of_verse}

{start_of_verse: Verse 5}
When [G]we've been [G7]there ten [C]thousand [G]years,
Bright [G]shining [Em]as the [D]sun,
We've [G]no less [G7]days to [C]sing God's [G]praise
Than [Em]when we'd [D]first be[G]gun.
{end_of_verse}
`),

  song('pd-be-thou-my-vision', { title: 'Be Thou My Vision', artist: 'Irish, tr. Mary Byrne & Eleanor Hull', key: 'D', time: '3/4', tempo: 96, tags: ['Hymn'] }, `
{start_of_verse: Verse 1}
[D]Be Thou my [G]Vision, O [Bm]Lord of my [A]heart;
[D]Naught be all [G]else to me, [Em]save that [A]Thou [D]art.
[D]Thou my best [Bm]thought, by [G]day or by [A]night,
[D]Waking or [G]sleeping, Thy [Em]presence [A]my [D]light.
{end_of_verse}

{start_of_verse: Verse 2}
[D]Be Thou my [G]Wisdom, and [Bm]Thou my true [A]Word;
[D]I ever [G]with Thee and [Em]Thou with [A]me, [D]Lord;
[D]Thou my great [Bm]Father, [G]I Thy true [A]son;
[D]Thou in me [G]dwelling, and [Em]I with [A]Thee [D]one.
{end_of_verse}

{start_of_verse: Verse 3}
[D]Riches I [G]heed not, nor [Bm]man's empty [A]praise,
[D]Thou mine in[G]heritance, [Em]now and [A]al[D]ways:
[D]Thou and Thou [Bm]only, [G]first in my [A]heart,
[D]High King of [G]Heaven, my [Em]Treasure [A]Thou [D]art.
{end_of_verse}

{start_of_verse: Verse 4}
[D]High King of [G]Heaven, my [Bm]victory [A]won,
[D]May I reach [G]Heaven's joys, O [Em]bright [A]Heaven's [D]Sun!
[D]Heart of my [Bm]own heart, [G]whatever be[A]fall,
[D]Still be my [G]Vision, O [Em]Ruler [A]of [D]all.
{end_of_verse}
`),

  song('pd-blessed-assurance', { title: 'Blessed Assurance', artist: 'Fanny Crosby & Phoebe Knapp', key: 'D', time: '9/8', tempo: 66, tags: ['Hymn'] }, `
{start_of_verse: Verse 1}
[D]Blessed as[D7]surance, [G]Jesus is [D]mine!
[D]Oh, what a [A]foretaste of [E7]glory di[A]vine!
[D]Heir of sal[D7]vation, [G]purchase of [D]God,
[G]Born of His [D]Spirit, [A7]washed in His [D]blood.
{end_of_verse}

{start_of_chorus}
[D]This is my [D7]story, [G]this is my [D]song,
[D]Praising my [A]Savior [E7]all the day [A]long;
[D]This is my [D7]story, [G]this is my [D]song,
[G]Praising my [D]Savior [A7]all the day [D]long.
{end_of_chorus}

{start_of_verse: Verse 2}
[D]Perfect sub[D7]mission, [G]perfect de[D]light,
[D]Visions of [A]rapture now [E7]burst on my [A]sight;
[D]Angels de[D7]scending [G]bring from a[D]bove
[G]Echoes of [D]mercy, [A7]whispers of [D]love.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
[D]Perfect sub[D7]mission, [G]all is at [D]rest;
[D]I in my [A]Savior am [E7]happy and [A]blest,
[D]Watching and [D7]waiting, [G]looking a[D]bove,
[G]Filled with His [D]goodness, [A7]lost in His [D]love.
{end_of_verse}

{chorus}
`),

  song('pd-come-thou-fount', { title: 'Come Thou Fount of Every Blessing', artist: 'Robert Robinson', key: 'D', time: '3/4', tempo: 100, tags: ['Hymn'] }, `
{start_of_verse: Verse 1}
[D]Come, Thou Fount of [G]every [D]blessing,
[D]Tune my heart to [A]sing Thy [D]grace;
[D]Streams of mercy, [G]never [D]ceasing,
[D]Call for songs of [A]loudest [D]praise.
[D]Teach me some me[G]lodious [D]sonnet,
[Bm]Sung by flaming [G]tongues a[A]bove;
[D]Praise the mount! I'm [G]fixed up[D]on it,
[D]Mount of Thy re[A]deeming [D]love.
{end_of_verse}

{start_of_verse: Verse 2}
[D]Here I raise mine [G]Eben[D]ezer;
[D]Hither by Thy [A]help I'm [D]come;
[D]And I hope, by [G]Thy good [D]pleasure,
[D]Safely to ar[A]rive at [D]home.
[D]Jesus sought me [G]when a [D]stranger,
[Bm]Wandering from the [G]fold of [A]God;
[D]He, to rescue [G]me from [D]danger,
[D]Interposed His [A]precious [D]blood.
{end_of_verse}

{start_of_verse: Verse 3}
[D]O to grace how [G]great a [D]debtor
[D]Daily I'm con[A]strained to [D]be!
[D]Let Thy goodness, [G]like a [D]fetter,
[D]Bind my wandering [A]heart to [D]Thee.
[D]Prone to wander, [G]Lord, I [D]feel it,
[Bm]Prone to leave the [G]God I [A]love;
[D]Here's my heart, O [G]take and [D]seal it,
[D]Seal it for Thy [A]courts a[D]bove.
{end_of_verse}
`),

  song('pd-doxology', { title: 'Doxology', artist: 'Thomas Ken · tune Old Hundredth', key: 'G', time: '4/4', tempo: 76, tags: ['Hymn'] }, `
[G]Praise God, [D]from [Em]whom all [C]bless[D]ings [G]flow;
[G]Praise Him, all [D]crea[Em]tures [C]here be[D]low;
[G]Praise Him a[D]bove, ye [C]heav'n[D]ly [G]host;
[G]Praise Father, [D]Son, [C]and [G]Ho[D]ly [G]Ghost.
[C]A[G]men.
`),

  song('pd-it-is-well', { title: 'It Is Well with My Soul', artist: 'Horatio Spafford & Philip Bliss', key: 'C', time: '4/4', tempo: 72, tags: ['Hymn'] }, `
{start_of_verse: Verse 1}
When [C]peace, like a [F]river, at[C]tendeth my [G]way,
When [C]sorrows like [Am]sea [D7]billows [G]roll;
What[C]ever my [F]lot, Thou hast [C]taught me to [Am]say,
It is [F]well, it is [G7]well with my [C]soul.
{end_of_verse}

{start_of_chorus}
It is [G]well (it is well)
With my [C]soul (with my soul);
It is [F]well, it is [C]well [G7]with my [C]soul.
{end_of_chorus}

{start_of_verse: Verse 2}
Though [C]Satan should [F]buffet, though [C]trials should [G]come,
Let [C]this blest as[Am]sur[D7]ance con[G]trol,
That [C]Christ has re[F]garded my [C]helpless es[Am]tate,
And hath [F]shed His own [G7]blood for my [C]soul.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
My [C]sin—oh, the [F]bliss of this [C]glorious [G]thought!—
My [C]sin, not in [Am]part [D7]but the [G]whole,
Is [C]nailed to the [F]cross, and I [C]bear it no [Am]more,
Praise the [F]Lord, praise the [G7]Lord, O my [C]soul!
{end_of_verse}

{chorus}

{start_of_verse: Verse 4}
And [C]Lord, haste the [F]day when my [C]faith shall be [G]sight,
The [C]clouds be rolled [Am]back [D7]as a [G]scroll;
The [C]trump shall re[F]sound, and the [C]Lord shall de[Am]scend,
Even [F]so, it is [G7]well with my [C]soul.
{end_of_verse}

{chorus}
`),

  song('pd-what-a-friend', { title: 'What a Friend We Have in Jesus', artist: 'Joseph Scriven & Charles Converse', key: 'G', time: '4/4', tempo: 84, tags: ['Hymn'] }, `
{start_of_verse: Verse 1}
[G]What a friend we [C]have in [G]Jesus,
[G]All our sins and [D]griefs to [G]bear!
[G]What a privi[C]lege to [G]carry
[G]Everything to [D]God in [G]prayer!
[D]O what peace we [G]often [D]forfeit,
[D]O what needless [A7]pain we [D]bear,
[G]All because we [C]do not [G]carry
[G]Everything to [D]God in [G]prayer!
{end_of_verse}

{start_of_verse: Verse 2}
[G]Have we trials [C]and temp[G]tations?
[G]Is there trouble [D]any[G]where?
[G]We should never [C]be dis[G]couraged;
[G]Take it to the [D]Lord in [G]prayer.
[D]Can we find a [G]friend so [D]faithful
[D]Who will all our [A7]sorrows [D]share?
[G]Jesus knows our [C]every [G]weakness;
[G]Take it to the [D]Lord in [G]prayer.
{end_of_verse}

{start_of_verse: Verse 3}
[G]Are we weak and [C]heavy-[G]laden,
[G]Cumbered with a [D]load of [G]care?
[G]Precious Savior, [C]still our [G]refuge—
[G]Take it to the [D]Lord in [G]prayer.
[D]Do thy friends de[G]spise, for[D]sake thee?
[D]Take it to the [A7]Lord in [D]prayer!
[G]In His arms He'll [C]take and [G]shield thee;
[G]Thou wilt find a [D]solace [G]there.
{end_of_verse}
`),

  song('pd-will-the-circle', { title: 'Will the Circle Be Unbroken', artist: 'Ada Habershon & Charles Gabriel', key: 'G', time: '4/4', tempo: 112, tags: ['Gospel'] }, `
{start_of_verse: Verse 1}
There are [G]loved ones in the [G7]glory,
Whose dear [C]forms you often [G]miss;
When you [G]close your earthly [Em]story,
Will you [G]join them [D7]in their [G]bliss?
{end_of_verse}

{start_of_chorus}
Will the [G]circle be un[G7]broken
[C]By and by, by and [G]by?
Is a [G]better home a[Em]waiting
In the [G]sky, [D7]in the [G]sky?
{end_of_chorus}

{start_of_verse: Verse 2}
In the [G]joyous days of [G7]childhood
Oft they [C]told of wondrous [G]love,
Pointed [G]to the dying [Em]Saviour;
Now they [G]dwell with [D7]Him a[G]bove.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
One by [G]one their seats were [G7]emptied,
One by [C]one they went a[G]way;
Here the [G]circle has been [Em]broken—
Will it [G]be com[D7]plete one [G]day?
{end_of_verse}

{chorus}
`),

  song('pd-swing-low', { title: 'Swing Low, Sweet Chariot', artist: 'Traditional spiritual', key: 'D', time: '4/4', tempo: 76, tags: ['Gospel'] }, `
{start_of_chorus}
Swing [D]low, sweet [G]chari[D]ot,
Coming for to carry me [A7]home;
Swing [D]low, sweet [G]chari[D]ot,
Coming for to [A7]carry me [D]home.
{end_of_chorus}

{start_of_verse: Verse 1}
I [D]looked over Jordan, and [G]what did I [D]see,
Coming for to carry me [A7]home?
A [D]band of angels [G]coming after [D]me,
Coming for to [A7]carry me [D]home.
{end_of_verse}

{chorus}

{start_of_verse: Verse 2}
If [D]you get there be[G]fore I [D]do,
Coming for to carry me [A7]home,
Tell [D]all my friends I'm [G]coming [D]too,
Coming for to [A7]carry me [D]home.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
Some[D]times I'm up and [G]sometimes I'm [D]down,
Coming for to carry me [A7]home,
But [D]still my soul feels [G]heavenly [D]bound,
Coming for to [A7]carry me [D]home.
{end_of_verse}

{chorus}
`),

  song('pd-when-the-saints', { title: 'When the Saints Go Marching In', artist: 'Traditional', key: 'G', time: '4/4', tempo: 120, tags: ['Gospel'] }, `
{start_of_verse: Verse 1}
Oh, when the [G]saints go marching in,
Oh, when the saints go marching [D7]in,
Oh, Lord, I [G]want to [G7]be in that [C]number,
When the [G]saints go [D7]marching [G]in.
{end_of_verse}

{start_of_verse: Verse 2}
Oh, when the [G]sun refuse to shine,
Oh, when the sun refuse to [D7]shine,
Oh, Lord, I [G]want to [G7]be in that [C]number,
When the [G]sun re[D7]fuse to [G]shine.
{end_of_verse}

{start_of_verse: Verse 3}
Oh, when the [G]trumpet sounds its call,
Oh, when the trumpet sounds its [D7]call,
Oh, Lord, I [G]want to [G7]be in that [C]number,
When the [G]trumpet [D7]sounds its [G]call.
{end_of_verse}
`),

  song('pd-silent-night', { title: 'Silent Night', artist: 'Joseph Mohr & Franz Gruber, tr. John Freeman Young', key: 'G', time: '3/4', tempo: 60, tags: ['Christmas'] }, `
{start_of_verse: Verse 1}
[G]Silent night, holy night,
[D7]All is calm, [G]all is bright
[C]Round yon Virgin, [G]Mother and Child.
[C]Holy Infant so [G]tender and mild,
[D7]Sleep in heavenly [G]peace,
[G]Sleep in [D7]heavenly [G]peace.
{end_of_verse}

{start_of_verse: Verse 2}
[G]Silent night, holy night,
[D7]Shepherds quake [G]at the sight;
[C]Glories stream from [G]heaven afar,
[C]Heavenly hosts sing [G]Alleluia!
[D7]Christ the Saviour is [G]born,
[G]Christ the [D7]Saviour is [G]born!
{end_of_verse}

{start_of_verse: Verse 3}
[G]Silent night, holy night,
[D7]Son of God, [G]love's pure light;
[C]Radiant beams from [G]Thy holy face
[C]With the dawn of re[G]deeming grace,
[D7]Jesus, Lord, at Thy [G]birth,
[G]Jesus, [D7]Lord, at Thy [G]birth.
{end_of_verse}
`),

  song('pd-joy-to-the-world', { title: 'Joy to the World', artist: 'Isaac Watts · tune Antioch', key: 'D', time: '2/4', tempo: 96, tags: ['Christmas'] }, `
{start_of_verse: Verse 1}
[D]Joy to the world! The Lord [A]is [D]come;
Let [G]earth re[A]ceive her [D]King;
Let every heart prepare Him room,
And heaven and nature sing,
And [A7]heaven and nature sing,
And [D]heaven, and [G]heaven, and [D]na[A]ture [D]sing.
{end_of_verse}

{start_of_verse: Verse 2}
[D]Joy to the earth! The Sav[A]iour [D]reigns;
Let [G]men their [A]songs em[D]ploy;
While fields and floods, rocks, hills and plains
Repeat the sounding joy,
Re[A7]peat the sounding joy,
Re[D]peat, re[G]peat, the [D]sound[A]ing [D]joy.
{end_of_verse}

{start_of_verse: Verse 3}
[D]No more let sins and sor[A]rows [D]grow,
Nor [G]thorns in[A]fest the [D]ground;
He comes to make His blessings flow
Far as the curse is found,
Far [A7]as the curse is found,
Far [D]as, far [G]as, the [D]curse [A]is [D]found.
{end_of_verse}

{start_of_verse: Verse 4}
[D]He rules the world with truth [A]and [D]grace,
And [G]makes the [A]nations [D]prove
The glories of His righteousness,
And wonders of His love,
And [A7]wonders of His love,
And [D]wonders, [G]wonders, [D]of [A]His [D]love.
{end_of_verse}
`),

  song('pd-o-come-all-ye-faithful', { title: 'O Come, All Ye Faithful', artist: 'John Francis Wade, tr. Frederick Oakeley', key: 'G', time: '4/4', tempo: 92, tags: ['Christmas'] }, `
{start_of_verse: Verse 1}
O [G]come, all ye [D]faithful, [G]joyful and [Am]tri[D]umphant,
O [G]come ye, O [Em]come ye to [A]Bethle[D]hem;
[G]Come and be[C]hold Him, [G]born the [Am]King of [D]angels;
{end_of_verse}

{start_of_chorus}
O [G]come, let us a[D]dore Him,
O [G]come, let us a[D]dore Him,
O [G]come, let us a[C]dore [G]Him,
[D]Christ the [G]Lord.
{end_of_chorus}

{start_of_verse: Verse 2}
[G]Sing, choirs of [D]angels, [G]sing in ex[Am]ul[D]tation;
[G]Sing, all ye [Em]citizens of [A]heaven a[D]bove!
[G]Glory to [C]God, [G]glory in the [Am]high[D]est;
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
Yea, [G]Lord, we [D]greet Thee, [G]born this hap[Am]py [D]morning;
[G]Jesus, to [Em]Thee be all [A]glory [D]given;
[G]Word of the [C]Father, [G]now in [Am]flesh ap[D]pearing;
{end_of_verse}

{chorus}
`),

  song('pd-we-wish-you', { title: 'We Wish You a Merry Christmas', artist: 'Traditional English carol', key: 'G', time: '3/4', tempo: 132, tags: ['Christmas'] }, `
{start_of_verse: Verse 1}
We [G]wish you a merry [C]Christmas,
We [A7]wish you a merry [D]Christmas,
We [B7]wish you a merry [Em]Christmas,
And a [C]happy [D7]New [G]Year.
{end_of_verse}

{start_of_chorus}
[G]Good tidings we [D]bring
To [A7]you and your [D]kin;
We [G]wish you a merry [Em]Christmas
And a [C]happy [D7]New [G]Year.
{end_of_chorus}

{start_of_verse: Verse 2}
Oh, [G]bring us a figgy [C]pudding,
Oh, [A7]bring us a figgy [D]pudding,
Oh, [B7]bring us a figgy [Em]pudding,
And a [C]cup of [D7]good [G]cheer.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
We [G]won't go until we [C]get some,
We [A7]won't go until we [D]get some,
We [B7]won't go until we [Em]get some,
So [C]bring some [D7]out [G]here.
{end_of_verse}

{chorus}
`),

  song('pd-what-child-is-this', { title: 'What Child Is This', artist: 'William Chatterton Dix · tune Greensleeves', key: 'Em', time: '3/4', tempo: 104, tags: ['Christmas'] }, `
{start_of_verse: Verse 1}
What [Em]child is [G]this, who, [D]laid to [Bm]rest,
On [Em]Mary's [Am]lap is [B7]sleeping?
Whom [Em]angels [G]greet with [D]anthems [Bm]sweet,
While [Em]shepherds [B7]watch are [Em]keeping?
{end_of_verse}

{start_of_chorus: Refrain}
[G]This, this is [D]Christ the [Bm]King,
Whom [Em]shepherds [Am]guard and [B7]angels sing;
[G]Haste, haste to [D]bring Him [Bm]laud,
The [Em]Babe, the [B7]Son of [Em]Mary.
{end_of_chorus}

{start_of_verse: Verse 2}
Why [Em]lies He [G]in such [D]mean es[Bm]tate,
Where [Em]ox and [Am]ass are [B7]feeding?
Good [Em]Christian, [G]fear: for [D]sinners [Bm]here
The [Em]silent [B7]Word is [Em]pleading.
{end_of_verse}

{start_of_chorus: Refrain}
[G]Nails, spear shall [D]pierce Him [Bm]through,
The [Em]cross be [Am]borne for [B7]me, for you;
[G]Hail, hail the [D]Word made [Bm]flesh,
The [Em]Babe, the [B7]Son of [Em]Mary!
{end_of_chorus}

{start_of_verse: Verse 3}
So [Em]bring Him [G]incense, [D]gold, and [Bm]myrrh,
Come, [Em]peasant, [Am]king, to [B7]own Him;
The [Em]King of [G]kings sal[D]vation [Bm]brings,
Let [Em]loving [B7]hearts en[Em]throne Him.
{end_of_verse}

{start_of_chorus: Refrain}
[G]Raise, raise the [D]song on [Bm]high,
The [Em]virgin [Am]sings her [B7]lullaby:
[G]Joy, joy, for [D]Christ is [Bm]born,
The [Em]Babe, the [B7]Son of [Em]Mary!
{end_of_chorus}
`),

  song('pd-go-tell-it', { title: 'Go Tell It on the Mountain', artist: 'John Wesley Work Jr.', key: 'G', time: '4/4', tempo: 104, tags: ['Christmas', 'Gospel'] }, `
{start_of_chorus}
[G]Go, tell it on the [C]mountain,
[G]Over the hills and [D]every[D7]where;
[G]Go, tell it on the [C]mountain
That [G]Jesus [D]Christ is [G]born.
{end_of_chorus}

{start_of_verse: Verse 1}
[G]While shepherds kept their [C]watching
O'er [G]silent flocks by [D]night,
Be[G]hold, throughout the [C]heavens
There [G]shone a [D]holy [G]light.
{end_of_verse}

{chorus}

{start_of_verse: Verse 2}
[G]The shepherds feared and [C]trembled
When [G]lo! above the [D]earth
Rang [G]out the angel [C]chorus
That [G]hailed our [D]Savior's [G]birth.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
[G]Down in a lowly [C]manger
The [G]humble Christ was [D]born,
And [G]God sent us sal[C]vation
That [G]blessed [D]Christmas [G]morn.
{end_of_verse}

{chorus}
`),

  song('pd-jingle-bells', { title: 'Jingle Bells', artist: 'James Lord Pierpont', key: 'G', time: '4/4', tempo: 120, tags: ['Christmas'] }, `
{start_of_verse: Verse 1}
[G]Dashing through the snow
In a one-horse open [C]sleigh,
O'er the [Am]fields we [D]go,
[D7]Laughing all the [G]way;
[G]Bells on bobtail ring,
Making spirits [C]bright;
What [Am]fun it is to [D]ride and sing
A [D7]sleighing song to[G]night!
{end_of_verse}

{start_of_chorus}
Jingle [G]bells, jingle bells,
Jingle all the way!
[C]Oh, what fun it [G]is to ride
In a [A7]one-horse open [D]sleigh, [D7]hey!
Jingle [G]bells, jingle bells,
Jingle all the way!
[C]Oh, what fun it [G]is to ride
In a [D]one-horse [D7]open [G]sleigh!
{end_of_chorus}
`),

  song('pd-red-river-valley', { title: 'Red River Valley', artist: 'Traditional', key: 'D', time: '4/4', tempo: 96, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
From this [D]valley they say you are going,
We will miss your bright eyes and sweet [A7]smile,
For they [D]say you are taking the [G]sunshine
That has [A7]brightened our pathway a [D]while.
{end_of_verse}

{start_of_chorus}
Come and [D]sit by my side if you love me,
Do not hasten to bid me a[A7]dieu,
But re[D]member the Red River [G]Valley,
And the [A7]cowboy who loved you so [D]true.
{end_of_chorus}

{start_of_verse: Verse 2}
Won't you [D]think of the valley you're leaving?
Oh, how lonely, how sad it will [A7]be.
Oh, [D]think of the fond heart you're [G]breaking,
And the [A7]grief you are causing to [D]me.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
I have [D]promised you, darling, that never
Will a word from my lips cause you [A7]pain;
And my [D]life, it will be yours for[G]ever
If you [A7]only will love me a[D]gain.
{end_of_verse}

{chorus}
`),

  song('pd-home-on-the-range', { title: 'Home on the Range', artist: 'Brewster Higley & Daniel Kelley', key: 'G', time: '3/4', tempo: 96, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
Oh, [G]give me a home where the [C]buffalo roam,
Where the [G]deer and the [A7]antelope [D7]play,
Where [G]seldom is heard a dis[C]couraging word,
And the [G]skies are not [D7]cloudy all [G]day.
{end_of_verse}

{start_of_chorus}
[D7]Home, [G]home on the range,
Where the [Em]deer and the [A7]antelope [D7]play;
Where [G]seldom is heard a dis[C]couraging word,
And the [G]skies are not [D7]cloudy all [G]day.
{end_of_chorus}

{start_of_verse: Verse 2}
How [G]often at night when the [C]heavens are bright
With the [G]light from the [A7]glittering [D7]stars,
Have I [G]stood here amazed and [C]asked as I gazed
If their [G]glory ex[D7]ceeds that of [G]ours.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
Where the [G]air is so pure, the [C]zephyrs so free,
The [G]breezes so [A7]balmy and [D7]light,
That I [G]would not exchange my [C]home on the range
For [G]all of the [D7]cities so [G]bright.
{end_of_verse}

{chorus}
`),

  song('pd-oh-susanna', { title: 'Oh! Susanna', artist: 'Stephen Foster', key: 'G', time: '2/4', tempo: 100, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
I [G]come from Alabama with my [D]banjo on my knee,
I'm [G]going to Louisiana, my [D]true love [D7]for to [G]see.
It [G]rained all night the day I left, the [D]weather it was dry,
The [G]sun so hot I froze to death; Su[D]sanna, [D7]don't you [G]cry.
{end_of_verse}

{start_of_chorus}
[C]Oh! Su[G]sanna, oh [D]don't you cry for me,
For I [G]come from Alabama with my [D]banjo [D7]on my [G]knee.
{end_of_chorus}

{start_of_verse: Verse 2}
I [G]had a dream the other night, when [D]everything was still;
I [G]thought I saw Susanna a-[D]coming [D7]down the [G]hill.
The [G]buckwheat cake was in her mouth, the [D]tear was in her eye;
Says [G]I, I'm coming from the South, Su[D]sanna, [D7]don't you [G]cry.
{end_of_verse}

{chorus}
`),

  song('pd-wayfaring-stranger', { title: 'Wayfaring Stranger', artist: 'Traditional', key: 'Em', time: '4/4', tempo: 76, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
I am a [Em]poor wayfaring stranger,
While [Am]travelling through this world of [Em]woe;
Yet there's no sickness, toil nor danger
In that bright [Am]world to [B7]which I [Em]go.
I'm going [C]there to see my [G]father,
I'm going [C]there no more to [B7]roam;
I'm only [Em]going over [Am]Jordan,
I'm only [Em]going [B7]over [Em]home.
{end_of_verse}

{start_of_verse: Verse 2}
I know dark [Em]clouds will gather round me,
I [Am]know my way is rough and [Em]steep;
Yet beauteous fields lie just before me,
Where God's re[Am]deemed their [B7]vigils [Em]keep.
I'm going [C]there to see my [G]mother,
She said she'd [C]meet me when I [B7]come;
I'm only [Em]going over [Am]Jordan,
I'm only [Em]going [B7]over [Em]home.
{end_of_verse}
`),

  song('pd-auld-lang-syne', { title: 'Auld Lang Syne', artist: 'Robert Burns', key: 'G', time: '4/4', tempo: 84, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
Should [G]auld acquaintance [D7]be forgot,
And [G]never brought to [C]mind?
Should [G]auld acquaintance [D7]be forgot,
And [C]days of [D7]auld lang [G]syne?
{end_of_verse}

{start_of_chorus}
For [G]auld lang [D7]syne, my dear,
For [G]auld lang [C]syne,
We'll [G]take a cup o' [D7]kindness yet,
For [C]auld [D7]lang [G]syne.
{end_of_chorus}

{start_of_verse: Verse 2}
And [G]there's a hand, my [D7]trusty friend,
And [G]give a hand o' [C]thine;
We'll [G]take a cup o' [D7]kindness yet,
For [C]days of [D7]auld lang [G]syne.
{end_of_verse}

{chorus}
`),

  song('pd-danny-boy', { title: 'Danny Boy', artist: 'Frederic Weatherly · tune Londonderry Air', key: 'C', time: '4/4', tempo: 66, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
Oh, Danny [C]boy, the [C7]pipes, the [F]pipes are [Fm]calling
From [C]glen to [Am]glen, and [Dm]down the mountain [G7]side.
The summer's [C]gone, and [C7]all the [F]roses [Fm]falling,
'Tis [C]you, 'tis you must [G7]go and I must [C]bide.
But come ye [G7]back when [F]summer's in the [C]meadow,
Or [Am]when the valley's [Dm]hushed and white with [G7]snow,
'Tis I'll be [C]here in [C7]sunshine [F]or in [Fm]shadow,
Oh, Danny [C]boy, oh [Am]Danny boy, I [Dm]love [G7]you [C]so!
{end_of_verse}

{start_of_verse: Verse 2}
But when ye [C]come, and [C7]all the [F]flowers are [Fm]dying,
If [C]I am [Am]dead, as [Dm]dead I well may [G7]be,
Ye'll come and [C]find the [C7]place where [F]I am [Fm]lying,
And [C]kneel and say an [G7]Ave there for [C]me.
And I shall [G7]hear, though [F]soft you tread a[C]bove me,
And [Am]all my grave will [Dm]warmer, sweeter [G7]be,
For you will [C]bend and [C7]tell me [F]that you [Fm]love me,
And I shall [C]sleep in [Am]peace until you [Dm]come [G7]to [C]me!
{end_of_verse}
`),

  song('pd-molly-malone', { title: 'Molly Malone', artist: 'James Yorkston', key: 'C', time: '3/4', tempo: 112, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
In [C]Dublin's fair [Am]city, where the [Dm]girls are so [G7]pretty,
I [C]first set my [Am]eyes on sweet [D7]Molly Ma[G7]lone,
As she [C]wheeled her wheel[Am]barrow, through [Dm]streets broad and [G7]narrow,
Crying, "[C]Cockles and [Am]mussels, a[Dm]live, a[G7]live, [C]oh!"
{end_of_verse}

{start_of_chorus}
A[C]live, alive, [Am]oh, a[Dm]live, alive, [G7]oh,
Crying, "[C]Cockles and [Am]mussels, a[Dm]live, a[G7]live, [C]oh!"
{end_of_chorus}

{start_of_verse: Verse 2}
She [C]was a fish[Am]monger, but [Dm]sure 'twas no [G7]wonder,
For [C]so were her [Am]father and [D7]mother be[G7]fore,
And they [C]each wheeled their [Am]barrow, through [Dm]streets broad and [G7]narrow,
Crying, "[C]Cockles and [Am]mussels, a[Dm]live, a[G7]live, [C]oh!"
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
She [C]died of a [Am]fever, and [Dm]no one could [G7]save her,
And [C]that was the [Am]end of sweet [D7]Molly Ma[G7]lone.
But her [C]ghost wheels her [Am]barrow, through [Dm]streets broad and [G7]narrow,
Crying, "[C]Cockles and [Am]mussels, a[Dm]live, a[G7]live, [C]oh!"
{end_of_verse}

{chorus}
`),

  song('pd-clementine', { title: 'Clementine', artist: 'Percy Montrose', key: 'G', time: '3/4', tempo: 120, tags: ['Folk'] }, `
{start_of_verse: Verse 1}
In a [G]cavern, in a canyon,
Excavating for a [D7]mine,
Dwelt a [D7]miner, forty-[G]niner,
And his [D7]daughter, Clemen[G]tine.
{end_of_verse}

{start_of_chorus}
Oh my [G]darling, oh my darling,
Oh my darling, Clemen[D7]tine,
You are [D7]lost and gone for[G]ever,
Dreadful [D7]sorry, Clemen[G]tine.
{end_of_chorus}

{start_of_verse: Verse 2}
Light she [G]was and like a fairy,
And her shoes were number [D7]nine,
Herring [D7]boxes, without [G]topses,
Sandals [D7]were for Clemen[G]tine.
{end_of_verse}

{chorus}

{start_of_verse: Verse 3}
Drove she [G]ducklings to the water
Every morning just at [D7]nine,
Hit her [D7]foot against a [G]splinter,
Fell in[D7]to the foaming [G]brine.
{end_of_verse}

{chorus}

{start_of_verse: Verse 4}
Ruby [G]lips above the water,
Blowing bubbles, soft and [D7]fine,
But a[D7]las, I was no [G]swimmer,
So I [D7]lost my Clemen[G]tine.
{end_of_verse}

{chorus}
`),
];

const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Three example sets, dated from today so the list opens with something coming up.
export function sampleSets(today = new Date()) {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const nextDay = dow => {
    const d = new Date(base);
    d.setDate(d.getDate() + (((dow - d.getDay() + 7) % 7) || 7));
    return d;
  };
  let eve = new Date(base.getFullYear(), 11, 24);
  if (eve < base) eve = new Date(base.getFullYear() + 1, 11, 24);
  const set = (id, name, date, notes, items) => ({
    id, name, date: ymd(date), notes,
    items: items.map(([songId, key], i) => ({ id: `${id}-${i + 1}`, songId, ...(key ? { key } : {}) })),
    createdAt: 0, updatedAt: 0,
  });
  return [
    set('sample-campfire', 'Campfire night', nextDay(6), 'Acoustic only. Wayfaring Stranger slow and quiet, then pick it back up.', [
      ['pd-red-river-valley'], ['pd-oh-susanna'], ['pd-home-on-the-range', 'A'], ['pd-wayfaring-stranger', 'Dm'],
      ['pd-clementine'], ['pd-will-the-circle'], ['pd-when-the-saints'],
    ]),
    set('sample-sunday', 'Sunday morning', nextDay(0), 'Full band. Doxology a cappella to close.', [
      ['pd-come-thou-fount'], ['pd-blessed-assurance'], ['pd-it-is-well', 'D'], ['pd-what-a-friend'], ['pd-doxology'],
    ]),
    set('sample-christmas-eve', 'Christmas Eve service', eve, 'Candles lit for Silent Night. Keys only on the first verse.', [
      ['pd-o-come-all-ye-faithful'], ['pd-what-child-is-this'], ['pd-go-tell-it'], ['pd-joy-to-the-world'],
      ['pd-silent-night', 'A'], ['pd-we-wish-you'],
    ]),
  ];
}
