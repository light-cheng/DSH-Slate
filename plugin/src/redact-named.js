/**
 * Redaction of values by the name of their key (SPEC §5.6): `password: x`, `"dbToken": "x"`,
 * `数据库密码＝x`, YAML blocks, table cells, XML elements.
 *
 * Shared with DSH-Mem0 as a whole file: it imports nothing. Call `redactYamlBlocks` for every text,
 * with line breaks or without: a block can be in a JSON string, and the function sees for itself when
 * there is nothing to do. It goes before every other rule, `redactNamedValues` after the ones for `Bearer x` and URLs and before the ones for
 * token shapes. Both keep to one pass over the text; what looks ahead is bounded or stops at the
 * next quote, so the cost grows with the length of the text. Both take every string of JSON in the text
 * on its own, without its escapes. With more rules between or after them put all of them into one
 * `redactInStrings(text, rules)`, so that the others see the strings that way too, and run those for
 * the shapes of tokens once more in `redactAfterEscapes(text, rules)`, for JSON that was cut.
 *
 * When a value and ordinary text look the same the value goes. What stays has a shape of its own:
 *  - a whole value that stands for another one: `null`, `true`, `$TOKEN`, `${x}`, `<token>`, by a name in
 *    capitals or with a key in it: `$summer`, `%summer%`, `{summer}`, `<summer>` go;
 *  - code by its form: a type after a colon (`password: string;`), a call by its name
 *    (`getPassword()`, `load(x)`, not `summer(9)`), only when its
 *    arguments are names or properties and no part of them between dots has a digit and 20 characters
 *    or more, or 8 or more and letters of both cases (`load(Zq7fakeA9)`, `load(oauth2Token)` go) and no index follows it (`load(x)[0]` goes), a property
 *    (`config.db.password`), an object, a comparison; for `token` names, but not
 *    `accessToken`, `refreshToken`, `sessionToken`, a variable: `x = newToken;`, an index: `x = args[name];`,
 *    and a note in brackets: `(optional)`. For other names what is indexed, in brackets or in backticks goes;
 *  - `required`, `optional`, and a sentence that starts with a function word (`the one from …`) or, on
 *    the line below the name, with an instruction (`explain how …`). Of other words below the name
 *    the first goes;
 *  - numbers for names that end in `token` / `令牌`: usage. Up to 7 digits in quotes or after
 *    a name like `access_token`, `authToken`, else up to 12. For passwords they go;
 *  - values in Chinese only, without quotes, that are a note as a whole: a word like `空`, a length
 *    (`至少八位`), or a first word like `请`, `必须`, `点击` with a word about accounts, characters or
 *    pages after it (`请在设置里改`; after `忘记密码：` also `联系管理员`). Any other goes: `至少还有你`,
 *    `密码：芝麻开门`, `重置密码：芝麻开门`;
 *  - a length: 1 to 3 digits and a measure word, `至少 8 位`, `8 characters`, not right after `=`. `芝麻开门123` has no
 *    measure word and goes.
 */

const MARK = '[REDACTED]';

// Longest first. `credentials`, but no other plural: `max_tokens`, `passwords` are other names.
const LATIN_KEY = 'api[ _-]?key|(?:secret|private)[ _-]?(?:access[ _-]?)?key|access[ _-]?key|passphrase|passcode|password|passwd|pwd|secret|token|credentials?';
const CHINESE_KEY = '密码|口令|密钥|秘钥|令牌|凭证';
/** `DB_PASS=`: in capitals only, `bypass`, `tests_pass` are other words. */
const KEY = new RegExp(`${LATIN_KEY}|(?<=[A-Z\\d]_)PASS|${CHINESE_KEY}`, 'gi');
/** The words after a value in Chinese, up to one that has a name in it. */
const PLAIN_WORDS = new RegExp(`(?:[ \\t]+(?![^\\s,;:，。；：]{0,40}(?:${LATIN_KEY}|_PASS|${CHINESE_KEY}))[^\\s,;:，。；：]+)*`, 'iy');

const HAN = /[\u3400-\u9fff]/;
const LETTER_OR_DIGIT = /[A-Za-z0-9]/;
const NAME_CHAR = /[\w.\u3400-\u9fff-]/;
const CLOSERS = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’', '「': '」', '『': '』' };
const OPENERS = { '"': '"', "'": "'", '`': '`', '”': '“', '’': '‘', '」': '「', '』': '『' };
/** Marks that end a value without quotes wherever they stand. */
const CHINESE_END = /[，。；、！？：）】」』》”“‘「『]/;
const NAME_LOOK = 200;
const QUOTE_LOOK = 1000;
const LONG_WORD = 2000;
const VALUE_LOOK = 256;

/** `match` of a sticky pattern at `at`, else ''. */
function matchAt(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? '';
}

/** Letters and digits, at least `min` characters, ASCII only. */
const looksSecret = (value, min) => value.length >= min && /^[!-~]+$/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value);

/** The same for values in which other characters are fine: `芝麻123`. */
const isMixed = (value, min) => value.length >= min && /[A-Za-z\u3400-\u9fff]/.test(value) && /\d/.test(value);

// ---- values that stay ----

const VALUE_END = String.raw`(?=$|[\s,;)}\]&"'\x60|，。；、！？）】」』》”’]|\\+["'\x60]|\/?>)`;
const VARIABLE = new RegExp(
  String.raw`(?:null|undefined|true|false|none|nil|\$[A-Za-z_]\w*|\$\d|\$env:\w+|%\w+%|\$?\{[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\}|\$?\{\{[^{}\r\n]{1,80}\}\}|<[A-Za-z_][\w-]*(?: [\w-]+){0,5}>)` + VALUE_END,
  'iy',
);
/** `<your password>`, `<value>`: what stands in the angle brackets says that something goes there. */
const PLACEHOLDER = /^<(?:your|the|an?|some|any|enter|insert|value|placeholder|example|redacted|hidden|masked|removed|omitted)(?![A-Za-z])/i;
const FIXED_WORD = new RegExp(`(?:required|optional)${VALUE_END}`, 'iy');
const TYPE = new RegExp(
  String.raw`(?:string|number|boolean|bool|str|int|integer|bytes|buffer|any|unknown|never|void|object|symbol|bigint|date|varchar|text|uint8array|arraybuffer|secretstr|secretstring|(?:promise|optional|array|readonly|partial|record|list|union|maybe|option)(?:<[^\r\n]{1,80}?>|\[[^\r\n]{1,80}?\]))(?:\(\d+\))?(?:\[\])?\??` + VALUE_END,
  'iy',
);
/** `typeof x`, `await x`: only for token names. */
const OPERATOR = /(?:typeof|await)[ \t]+[A-Za-z_$]/y;
/** `id-token: write` in a GitHub workflow. */
const STATEMENT = /return[ \t]+["'`\w$({[]|\/\*/y;
const PERMISSION = new RegExp(`(?:read|write)${VALUE_END}`, 'y');
/** What stands before the brackets of a call: `getToken`, `db.get`, `await load`, `new Key`, `function`, `$`. */
const CALLEE = /(?:(?:async[ \t]+)?function\b[ \t*]*[\w$]*[ \t]*|(?:await[ \t]+)?(?:new[ \t]+)?[A-Za-z_$][\w$]*(?:[?!]?\.[\w$]+)*[ \t]?)(?=\()/y;
const CHAINED = /(?:[?!]?\.[A-Za-z_$][\w$]*|(?:\?\.)?\[[^\]\r\n]{1,200}\])+/y;
const ARGUMENT = String.raw`(?:\.\.\.)?[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_$][\w$]*)*!?`;
const ARGUMENTS = new RegExp(`^\\s*(?:${ARGUMENT}(?:\\s*,\\s*${ARGUMENT})*\\s*,?\\s*)?$`);
/** What code goes on with after a call. `getPassword()x9`, `load(x)!9` are no calls. */
const AFTER_CALL = /$|[\s,;)}\]，。；：、！？）】」』》”’]|["'`](?![\w$])|\\+["'`nrt]|[.:?!](?=$|[\s"'`),;])|\|\||&&|[!=]==?|=>|<\//y;
/** `right[i]`, `tokens[index + 1]`. */
const ELEMENT = new RegExp(String.raw`[A-Za-z_$][A-Za-z_$.]*\[[A-Za-z_$][A-Za-z_$.]*\d{0,2}(?:[ \t]*[-+*][ \t]*[\w$]+)?\](?:\[\w{1,20}\]|\.[A-Za-z_$]+)*` + VALUE_END, 'y');
/** Names of functions and commands in one word; other single words may be a password: `summer(9)`. */
const FUNCTION = /^(?:load|read|get|fetch|find|require|parse|decrypt|encrypt|hash|bcrypt|crypt|sign|verify|decode|encode|generate|gen|random|rand|create|make|build|input|prompt|ask|getenv|env|int|str|string|bytes|hex|lookup|resolve|quote|escape|trim|strip|format|concat|join|replace|slice|substring|check|validate|use|ref|computed|expect|field|column|text|uuid|nanoid|pop|recv|next|peek|json|md|sha|hexdigest|String|Number|Boolean|Symbol|Buffer|Field|Column|Depends|Array|Object|Promise)$/;
/** What an index is read from: `argv[1]`, `parts[0]`. */
const LISTS = /^\$?_*(?:args?|argv|parts?|match(?:es)?|m|params?|rows?|env(?:iron)?|config|cfg|conf|data|values?|fields?|words?|lines?|items?|results?|res|groups?|keys?|options?|opts|settings|headers?|body|query|props|state|input|inputs|post|get|request|session|cookies?|server|split|list|arr|array|obj|map|record|entry|pair|creds?)$/i;
/** `load`, `getValue`, `read_file`, `db.fetch`, `Token`: a name of code by its form, not any word. */
const NAME_FORM = /[a-z][A-Z]|[A-Za-z\d]_[A-Za-z]|^[$_]+[A-Za-z]*[._]/;
function isCodeName(name, known) {
  if (SECRET_NAME.test(name) || NAME_FORM.test(name)) return true;
  const parts = name.replace(CODEC, '').split(/[?!]*\./);
  return parts.some((part) => known.test(part)) || (parts.length > 1 && PROPERTY_ROOT.test(name)) || parts.length === 1 && name !== '' && parts[0] === '';
}
const GROUP = /\([A-Za-z_$][\w$.]*[ \t]+(?:[=!<>|&?+*-]|as\b)/y;
const QUALIFIED_TYPE = new RegExp(String.raw`[A-Z][A-Za-z]*(?:\.[A-Z][A-Za-z]*)+` + VALUE_END, 'y');
/** `{ …, setupToken: tok }`, `, setupToken: tok, …` */
const FIELD = /[A-Za-z_$]+(?=[ \t]*\}|,[ \t]*\.\.\.)/y;
const CAMEL = new RegExp(`[a-z]+(?:[A-Z][a-z]+)+${VALUE_END}`, 'y');
const IDENTIFIER = new RegExp(`[A-Za-z_$]+${VALUE_END}`, 'y');
const OBJECT = /(?:[[{(]+(?=$|[\s"'`])|\{[A-Za-z_]\w*\??:)/y;
/** `argv[1]`, `os.environ["DB"]`, `rows[0].name` */
const INDEXED = /[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_$][\w$]*)*(?:(?:\?\.)?\[(?:"[^"\r\n]{1,80}"|'[^'\r\n]{1,80}'|[^\]"'\r\n]{1,80})\])+(?:[?!]?\.[A-Za-z_$][\w$]*|(?:\?\.)?\[(?:"[^"\r\n]{1,80}"|'[^'\r\n]{1,80}'|[^\]"'\r\n]{1,80})\]|\(\)){0,8}/y;
const PROPERTY = new RegExp(String.raw`[A-Za-z_$][\w$]*(?:[?!]?\.[A-Za-z_$][\w$]*)+[!?]?` + VALUE_END, 'y');
/** `newToken`, `new_token`, `token`, not `mytoken`. */
const KEYED = /^(?:token|secret|password|key|credentials?)$|[a-z\d](?:Token|Secret|Password|Passphrase|Key|Credentials?)$|_(?:token|secret|password|key|credentials?)$/;
/** What a property is read from, or a last name that is about secrets. Else it may be a token. */
const PROPERTY_ROOT = /^\$?(?:this|self|args?|argv|params?|props|state|config\w*|conf|cfg|env\w*|process|req|request|res|response|body|headers?|query|options?|opts|settings?|user|account|data|input|form|event|e|ctx|context|app|db|os|import|window|document|vars?|secrets?|values?|result|session|auth|client|server|module|item|row|payload|creds?|credentials?|import_meta)[?!]?\./i;
const PROPERTY_LEAF = /(?:pass(?:word|wd|phrase)?|pwd|token|secret|key|credentials?|auth)[!?]?$/i;
const SENTENCE = /(?:at|the|an?|see|must|should|shall|can|cannot|may|might|will|would|is|are|was|were|be|been|has|have|had|not|no|if|when|where|while|for|from|to|in|on|of|by|with|without|and|or|but|as|this|that|these|those|it|its|your|our|their|you|we|they|please|use|used|enter|leave|same|between|minimum|maximum|min|max|only|any|each|every|needs?|contains?)[ \t]+(?:[A-Za-z][a-z]*|\d+)(?=$|[\s,.;:!?)])/iy;
/** `explain how to reset it`, `ask the administrator`: on the line below the name. */
const INSTRUCTION = /(?:(?:explain|describe|ask|contact)[ \t]+[A-Za-z]|(?:click|choose|pick|set|reset|change|create|type|check|read|find|get|go|open|run|copy|paste|store|keep|make|follow|visit|call|send|add|update|generate|provide|specify|remember|request|select|write|do|how|what|why|which|who)[ \t]+(?:the|an?|to|it|its|your|our|this|that|these|those|one|on|in|at|for|from|with|if|is|not|how|where|when|what)(?=$|[\s,.;:!?)]))/iy;
const CHINESE_ONLY = /^[\p{Script=Han}（《〈【—·…]+$/u;
/** `密码：空`: the whole value. `密码：空山新雨` is one. */
const CHINESE_WORD = /^(?:空|无|暂无|没有|未设置|已设置|必填|必填项|选填|选填项|可选|请输入|请填写?|请?点(?:击|此|这里|这儿|击?此处|击这里)|(?:请?(?:参见|详见|参考|参阅|见))(?:上文|下文|上面|下面|上方|下方|附表|备注)?|请?(?:勿|不要)(?:外传|泄露|分享|共享)|(?:请|请?(?:妥善|自行|务必))(?:保管|保存|牢记|记住)|(?:流程|方法|步骤|方式|入口|教程)如下)(?:（.*)?$/;
/**
 * What a note about a password speaks of. A first word alone does not make a note: `至少还有你`,
 * `请在我身边`, `点击心动`, `打开心门` are as good a password as any.
 */
const TOPIC = String.raw`(?:密码|口令|密钥|令牌|凭证|账号|帐号|账户|帐户|用户名|手机号|数字|字母|大写|小写|字符|符号|英文|空格|长度|为空|留空|相同|一致|重复|他人|别人|管理员|客服|运维|设置|页面|后台|官网|邮箱|邮件|短信|链接|按钮|菜单|步骤|提示|说明(?!白)|文档|手册|附录|附件|登录|注册|输入|填写|修改|重置|更改|更换|找回|申请|验证|首页|系统|平台|配置|环境变量|(?:右上|右下|左上|左下)角)`;
const CHINESE_NUMBER = '[一二两三四五六七八九十百]{1,4}';
/** `至少八位`, `不少于八个字符`, `至少一个大写字母`, not `最多三天`. */
const CHINESE_LENGTH = new RegExp(`^(?:长度)?(?:至少|最少|最多|不少于|不多于|不超过|不低于|不(?:能|可|可以|得|要)(?:少于|多于|低于|超过|小于|大于)|必须|需要|需)?(?:是|为|有|要)?${CHINESE_NUMBER}(?:[到至—]${CHINESE_NUMBER})?(?:位|个?(?:字符|字母|数字|符号|汉字|(?:大写|小写|英文|特殊)(?:字母|字符|符号)))(?:以上|以内|以下|左右|之间|之内|或|和|与|加|及|的|数字|字母|字符|符号|大小写|英文|组合|密码|口令|长度)*(?:（.*)?$`);
/** `密码：请在这里输入`: how a note starts; a word of TOPIC has to follow. */
const CHINESE_NOTE = new RegExp(`^(?:至少|最少|最多|必填|选填|不(?:能|可|可以|得|允许|要|支持)|必须|请|勿|点(?:击|此|这|右上|右下|左上|左下|上方|下方|一下)|见|参见|详见|参考).*?${TOPIC}`);
/** After `忘记密码：` and the like more words start a note: `联系管理员`, `流程见文档`. */
const CHINESE_HELP = new RegExp(`^联系(?:我们|我)$|^(?:点开|联系|前往|进入|打开|通过|登录|可以|需要|发送|扫码|跳转|返回|流程|方法|步骤|方式|入口|教程|找|去|到|在|按|先|向|从).*?${TOPIC}`);
const HELP_BEFORE = /(?:忘记|忘了|重置|修改|更改|找回|设置)(?:了|你的|您的|我的)?(?:登录)?$/;
const LENGTH = /(?:(?:长度|至少|最少|最多|不少于|不超过|不低于|必须|需要|需|应|要|为|是|有|满|大于|小于)[ \t]*)*\d{1,3}(?:[ \t]*(?:[-~–—到至]|to)[ \t]*\d{1,3})?\+?(?:[ \t]*(?:[位字]|个(?=[ \t]*(?:字|数字|符号|大写|小写|英文|特殊))|(?:[天年月周日次]|个月|小时|分钟)(?=[ \t]*(?:以内|之内|内|后|有效|过期|失效|更换)))|[ \t]+(?:characters?|chars?|digits?|letters?|symbols?)\b)(?:以上|以内|以下|左右|之间|之内|内|后|前|或|和|与|加|及|的|数字|字母|字符|符号|大小写|英文|组合|密码|口令|长度|过期|有效|更多)*(?=$|[\s,.;:!?)，。；：、！？（）])/iy;
const COUNT = /^[\d,._]*\d[\d,._]*$/;
/** Long parts with digits belong to a token rather than to a name. */
const looksRandom = (name) => name.split('.').some((part) => part.length >= 20 && /\d/.test(part));

/** `$ecret9`, `{abc123}`, `x7Kq(9)`: digits without `_`, capitals only or a key in it are no name. */
const SECRET_NAME = new RegExp(`${LATIN_KEY}|(?:^|[_-])(?:pass|pw)(?:$|[_-])|[a-z]Pass(?:$|[A-Z])`, 'i');
const isName = (name) => !/\d/.test(name) || /^\$\d$|_/.test(name) || !/[a-z]/.test(name) || new RegExp(KEY.source, 'i').test(name);
function isVariable(text, at) {
  const found = matchAt(VARIABLE, text, at);
  return found !== '' && !looksRandom(found) && isName(found);
}

/**
 * A stand-in for another value at `at`, or ''. A single name in lower case has to be about secrets:
 * `$db_password`, `{token}`; `$summer`, `%summer%`, `<summer>` may be the password itself. Names in
 * capitals, `${x}`, `$1`, paths (`{config.db}`) and expressions have a form of their own.
 */
function standIn(text, at) {
  if (!isVariable(text, at)) return '';
  const found = matchAt(VARIABLE, text, at);
  if (!/^[$%{<]/.test(found) || /^\$(?:\d|\{)/.test(found) || PLACEHOLDER.test(found)) return found;
  const name = found.replace(/^\$env:/i, '').replace(/^[${%<\s]+|[}%>\s]+$/g, '');
  if (!/[a-z]/.test(name) || SECRET_NAME.test(name)) return found;
  return found[0] === '{' && /[^\w$-]/.test(name) ? found : '';
}

/** Functions with digits in their names. */
const CODEC = /(?:^|(?<=[._$])|(?<=[a-z])(?=[A-Z]))(?:[Ss]ha|[Mm]d|[Bb]ase|[Bb]|[Uu]tf|[Vv]|[Oo]auth|OAuth|[Hh]s|[Rr]s|[Ee]s|[Ee]d|[Aa]es|[Ii]nt|[Uu]int|[Ss])\d+(?=$|[A-Z_.$]|url|encode|decode|sum|hex)/g;

/** `token: 1200`, `"1,200"`. In quotes or after `access_token` a number of 8 digits may be the token. */
const GROUPED = /^\d{1,3}(?:,\d{3})+$/;
const isCount = (kind, value, quoted) => (kind.token || (kind.lone && !quoted)) && COUNT.test(value.replace(/^-/, ''))
  && ((kind.lone && !quoted && GROUPED.test(value)) || value.replace(/\D/g, '').length <= (quoted || kind.wide || kind.lone ? 7 : 12));

/** One part of a path that reads like the name of a directory, also with a space in it. */
const DIRECTORY = /^[\p{L}\p{N}\p{Co}_.@~-]+(?: [\p{L}\p{N}\p{Co}_.@~-]+)*$/u;

/** `/Users/x/proj`, `~/code/app`: two parts or more, none of them random (`aB3xQ9z`). */
function isDirectoryPath(value) {
  if (value.length > QUOTE_LOOK || !/^~?\/[\p{L}\p{Co}_.]/u.test(value)) return false;
  const parts = value.replace(/^~?\/|\/$/g, '').split('/');
  return parts.length > 1 && parts.every((part) => DIRECTORY.test(part) && !(/[a-z]/.test(part) && /[A-Z]/.test(part) && /\d/.test(part)) && !/(?=[A-Za-z]*\d)[A-Za-z\d]{20}/.test(part));
}

/**
 * The working directory: `pwd`, `PWD`, `Pwd` only, every other path may be the value. `Pwd=/tmp`,
 * `Pwd=./src` without quotes stay too, as before 0.3.6.
 */
const isDirectory = (kind, value, quoted) => kind.directory && (isDirectoryPath(value) || (!quoted && kind.directory === 'Pwd' && /^(?:(?:~|\.\.?)?\/|[A-Za-z]:\\)/.test(value)));

/** `config.db1.password`, but not `app.Zq8kfake`: what mixes letters and digits is no name. */
function isPath(property) {
  if (looksRandom(property)) return false;
  const parts = property.replace(/[?!]/g, '').split('.').map((part) => part.replace(CODEC, ''));
  return parts.every((part, i) => !/\d/.test(part) || !/[a-z]/.test(part)
    || (i < parts.length - 1 ? /^[A-Za-z$_]+\d{1,2}$/ : /(?:password|passwd|pwd|token|secret|key)\d$/i).test(part));
}

/**
 * `prevToken = token;`, `lastToken = currentItem`: a variable, by its name, its `;` or the
 * camel case of the key. `user_token = abcdef` may be a value.
 */
function isIdentifier(text, at, kind) {
  const name = matchAt(IDENTIFIER, text, at);
  if (kind.wide && !kind.code) return KEYED.test(name);
  // `fake’mid9`, `fake|pipe9`, `fake,comma9` only start like a name.
  if (!/^(?:$|[\s;)}\]]|,(?:$|\s))/.test(text.slice(at + name.length, at + name.length + 2))) return false;
  return name !== '' && (kind.code || kind.camel || text[at + name.length] === ';' || /[a-z][A-Z]/.test(name) || PROPERTY_LEAF.test(name));
}

/** `{{ summer }}`, `<summer holiday>`: the form of a stand-in, but it may be the password: all of it goes. */
function nameOnly(text, at, kind, tight = false) {
  if ((kind.loose && !(tight && text[at] === '<')) || !isVariable(text, at) || standIn(text, at)) return '';
  return matchAt(VARIABLE, text, at);
}

/** Code in backticks: a variable, an option, one word (`token: \`start\` and \`end\``), a template. */
function staysInBackticks(text, at, value, kind) {
  if (!kind.loose && !(kind.code && /['"]/.test(value))) return false;
  if (standIn(text, at) === value || (kind.loose && matchAt(VARIABLE, text, at) === value)) return true;
  if (kind.token && /^--[a-z][\w{},-]*$/.test(value)) return true;
  if (kind.token && /^[A-Za-z]{1,12}$/.test(value) && /^`,? (?:and|or) `/.test(text.slice(at + value.length, at + value.length + 8))) return true;
  if (!/\$\{[^}]*\}/.test(value)) return false;
  // `setup_${randomBytes(16)}`: what is written out is too short for a secret.
  const written = value.replace(/\$\{[^}]*\}/g, '');
  return written.length <= 12 && !/[`'"{}]/.test(written) && (/[_-]$/.test(written) || !isMixed(written, 6));
}

/**
 * A value in Chinese only: a password unless it reads like a note. After `是` / `为` and after
 * `令牌`, `token` it is nearly always one (`密码是必填项`, `令牌：用完了`).
 */
function isChineseNote(kind, value, before, separator, quote) {
  if (!CHINESE_ONLY.test(value)) return false;
  if (!/[:：=＝]/.test(separator) && !(kind.password && separator.includes('\n'))) return true;
  if (!kind.password && !(/^[=＝]\s*$/.test(separator) || (!kind.weak && !kind.chinese && (quote ? /[=＝]/ : /[:=]/).test(separator)))) return true;
  if (quote.endsWith('`')) return true; // "`apiKey`：优先使用…" in documentation
  return isNoteText(value.replace(/^（/, ''), before);
}

function isNoteText(value, before) {
  return CHINESE_WORD.test(value) || CHINESE_LENGTH.test(value) || CHINESE_NOTE.test(value) || (HELP_BEFORE.test(before) && CHINESE_HELP.test(value));
}

const CALL_LOOK = 400;

/** The bracket that closes the one at `at` on this line, brackets in quotes aside, else -1. */
function closingBracket(text, at, limit) {
  let depth = 0;
  let quote = '';
  for (let i = at; i < limit && text[i] !== '\n' && text[i] !== '\r'; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')' && (depth -= 1) === 0) return i;
  }
  return -1;
}

/**
 * An argument that may be the password though it is written like a name: a part between dots with a
 * digit and 20 characters, or 8 and letters of both cases. `oauth2Token` goes with them.
 */
const hasRandomPart = (args) => (args.match(/[\w$]+/g) ?? []).some((part) => /\d/.test(part) && (part.length >= 20 || (part.length >= 8 && /[a-z]/.test(part) && /[A-Z]/.test(part))));

/** Whether a call is given names and properties only: a string or a number may be the password. */
function namesOnly(args) {
  if (!ARGUMENTS.test(args) || hasRandomPart(args)) return false;
  return (args.match(/[\w$]+/g) ?? []).every((part) => isName(part.replace(CODEC, '')) || /^[A-Za-z_$]+\d{1,2}$/.test(part));
}

/**
 * The call at `at` when its name is one of code (`getPassword(…)`, `load(…)`, not `summer(9)`), with
 * what is chained to it: `{ end, stays, closed, args }`. It stays when every bracket has names only
 * and nothing is stuck to its end. One that goes on below ends with its line.
 */
function callAt(text, at, kind, spaced) {
  const callee = matchAt(CALLEE, text, at);
  if (!callee) return undefined;
  const limit = Math.min(text.length, at + CALL_LOOK);
  const prefixed = /^(?:await|new)[ \t]+\w|^(?:async[ \t]+)?function\b/.test(callee);
  const name = callee.trim();
  let args = '';
  let names = true;
  let closed = true;
  let code = prefixed;
  let end = at + callee.length;
  while (text[end] === '(') {
    const close = closingBracket(text, end, limit);
    closed = close >= 0;
    let stop = close;
    if (!closed) for (stop = end; stop < limit && text[stop] !== '\n' && text[stop] !== '\r'; stop += 1);
    if (!closed) {
      // `{'密码:load(': 1}`: the call ends with the name it is in.
      const key = /^[^"'`]*(?=\\*["'`]\s*:)/.exec(text.slice(end + 1, stop));
      if (key) stop = end + 1 + key[0].replace(/\\+$/, '').length;
    }
    const inner = text.slice(end + 1, stop);
    if (!prefixed && end === at + callee.length) {
      if (!closed && /\s$/.test(callee)) return undefined;
      if (name === '$') code = isCodeName(/^[ \t]*([\w.-]*)/.exec(inner)[1].replace(/-/g, '_'), FUNCTION) || /\s/.test(inner.trim());
      else {
        if (/\s$/.test(callee) || !isName(name.replace(CODEC, ''))) return undefined;
        // `text(config.api_key)`, `list.map((x) => …`
        code = /=>|^[ \t]*[A-Za-z_$][\w$]*[?!]?\.[A-Za-z_$]/.test(inner) || (/^[ \t]*[A-Za-z_$][\w$]*[ \t]*(?:,|$)/.test(inner) && SECRET_NAME.test(inner))
          || (kind.code && spaced) || isCodeName(name, FUNCTION);
      }
      if (!code) return undefined;
    }
    args += ` ${inner}`;
    names &&= namesOnly(name === '$' ? inner.replace(/(?<=\w)-(?=[a-z])/g, '_') : inner);
    end = closed ? close + 1 : stop;
    if (!closed) break;
    // `load(x).Zq7fakeA9`: as for an argument. `load(x)[0]`: no index stays.
    const chain = matchAt(CHAINED, text, end);
    for (const [part, index] of chain.matchAll(/\[([^\]]*)\]|[\w$]+/g)) {
      args += ` ${index ?? part}`;
      names &&= index === undefined && namesOnly(part);
    }
    end += chain.length;
  }
  AFTER_CALL.lastIndex = end;
  return { end, closed, args, stays: names && (!closed || AFTER_CALL.test(text)) };
}

/** `tokens.slice(1, 3)`: for a variable in code only what may be a token itself is hidden. */
const hasSecret = (args) => (args.match(/[^\s"'`(),]+/g) ?? []).some((part) => isMixed(part, 6) && !(part.includes('.') && isPath(part)));

/** Whether a call stays. Right after `=` a variable gets no more room than a password. */
const keepsCall = (call, kind, tight) => call.stays || ((kind.loose || kind.code) && !tight && call.closed && !hasSecret(call.args) && !hasRandomPart(call.args));

/** An object or a list. `{summer:9}` without a space or a quote may be the value. */
function isObject(text, at, kind, quoted) {
  if (!matchAt(OBJECT, text, at)) return false;
  if (kind.chinese && !quoted && /^[[{(]+["'`]/.test(text.slice(at, at + 8))) return false;
  return !/^\{\w+\??:[^\s"'`{[]/.test(text.slice(at, at + VALUE_LOOK));
}

const GROUP_WORD = /^(?:none|null|unchanged|hidden|masked|redacted|removed|omitted|empty|blank|unset|not (?:set|shown|changed))$/i;
/** Index of the bracket that closes the one at `at`, on the line and near, else -1. */
function closingBracketOf(text, at) {
  const close = CLOSE[text[at]];
  let depth = 0;
  for (let end = at; end < text.length && end < at + VALUE_LOOK && text[end] !== '\n'; end += 1) {
    if (text[end] === text[at]) depth += 1;
    else if (text[end] === close && (depth -= 1) === 0) return end;
  }
  return -1;
}

/** `(see wiki)`, `（至少 8 位）`, `(config.db.password)`: a note or a reference as a whole. */
function isGroup(text, at, kind, options) {
  const end = closingBracketOf(text, at);
  if (end < 0) return false;
  // `(value) => …` for a variable in code.
  if (/^[ \t]*(?::[^=\r\n]{1,40})?=>/.test(text.slice(end + 1, end + 60))) return kind.loose || kind.code;
  if (!/^(?:$|[\s,.;:!?)}\]"'`，。；：、！？）】」]|[.[]\w)/.test(text.slice(end + 1, end + 3))) return false;
  const inner = text.slice(at + 1, end).trim();
  if (inner === '' || GROUP_WORD.test(inner) || matchAt(INSTRUCTION, inner, 0)) return true;
  if (CHINESE_ONLY.test(inner)) return isNoteText(inner, '');
  // Between full-width brackets there is prose, no code.
  if (text[at] === '（') return matchAt(FIXED_WORD, inner, 0) !== '' || matchAt(LENGTH, inner, 0) !== '' || matchAt(SENTENCE, inner, 0) !== '';
  if ((kind.loose || kind.code) && /^[!A-Za-z_$][\w$.!?()[\]"']*[ \t]+(?:\|\||&&|\?\?|[?+]|as|===?|!==?|=|if|or)[ \t]/.test(inner)) return !hasSecret(inner);
  return stays(inner, 0, kind, options);
}

/** What stays on its own goes in brackets, `password: (required)`, but not for a token that is a variable. */
function bracketsGo(text, at, kind, tight) {
  return !(kind.token && !kind.access && (text[at] === '(' || !tight)) && !/^[(（][ \t]*[)）]/.test(text.slice(at, at + 9));
}

/** Whether the text at `at` is a stand-in, code or a note, not a value. */
function stays(text, at, kind, { colon = false, tight = false, spaced = false, quoted = false } = {}) {
  // `token: $summer` is code or prose, as before.
  if (kind.loose && !(tight && /[%<]/.test(text[at])) ? isVariable(text, at) : standIn(text, at)) return true;
  if (nameOnly(text, at, kind, tight)) return false;
  const call = callAt(text, at, kind, spaced);
  // Open at the end of the line: names only as well, but for a token that is a variable.
  if (call) return keepsCall(call, kind, tight) || (!call.closed && !tight && kind.token && !kind.access && !hasSecret(call.args) && !hasRandomPart(call.args));
  if ((!tight && matchAt(FIXED_WORD, text, at)) || (kind.token && matchAt(OPERATOR, text, at)) || isObject(text, at, kind, quoted)) return true;
  if (colon && (matchAt(TYPE, text, at) || (kind.permission && matchAt(PERMISSION, text, at)))) return true;
  // An index stays only for a token that is a variable in code: `token = args[name]`. `tokens[0]`, 8
  // characters with a digit before the bracket closes, goes, as before 0.3.6.
  const index = matchAt(INDEXED, text, at);
  if (index) return kind.token && !kind.access && !tight && !isMixed(/^[^\s\]]*/.exec(index)[0], 8);
  if (/[(（]/.test(text[at]) && isGroup(text, at, kind, {})) return !bracketsGo(text, at, kind, tight);
  const property = matchAt(PROPERTY, text, at);
  if (property && isPath(property) && (PROPERTY_ROOT.test(property) || PROPERTY_LEAF.test(property))) return true;
  if (kind.code) {
    // `firstToken = node.computed`, `idToken = (last = `, `getToken: Source.Options`
    if (spaced && (matchAt(GROUP, text, at) || (property && isPath(property)))) return true;
    if (colon && (matchAt(QUALIFIED_TYPE, text, at) || matchAt(FIELD, text, at))) return true;
  }
  // `'x-api-key': apiKey`
  if ((quoted || kind.token) && matchAt(STATEMENT, text, at)) return true;
  if (quoted && !kind.password && colon && matchAt(CAMEL, text, at) && PROPERTY_LEAF.test(matchAt(CAMEL, text, at))) return true;
  const element = kind.token ? matchAt(ELEMENT, text, at) : '';
  if (element && ((kind.code && spaced) || isCodeName(element.slice(0, element.indexOf('[')), LISTS))) return true;
  if (kind.token && !kind.access && spaced && isIdentifier(text, at, kind)) return true;
  // Right after `=` it is a value, not a note.
  return !tight && (matchAt(LENGTH, text, at) !== '' || matchAt(SENTENCE, text, at) !== '');
}

// ---- where a value without quotes ends ----

const NEXT_KEY = /[,;]["'“]?[A-Za-z_\u3400-\u9fff][\w.\u3400-\u9fff-]{0,40}["'”]?[ \t]*(?:[:：＝]|=(?!=))/y;
/** `"next":` */
const FIELD_NAME = /["'`][\w.\u3400-\u9fff-]{1,40}["'`][ \t]*[:：]/y;
const NEXT_NAME = /[A-Za-z_][\w.-]{0,40}[ \t]*[:：=＝]/y;
const CLOSE = { '(': ')', '（': '）' };
const BRACKETS = { ')': '(', '}': '{', ']': '[' };

/**
 * End of the value that starts at `start`. `wide`: names whose values have always been taken up to
 * the next space or quote, brackets and next keys included (`password=x)`).
 */
function bareEnd(text, start, wide, chinese) {
  const open = { '(': 0, '{': 0, '[': 0 };
  let i = start;
  for (; i < text.length; i += 1) {
    const ch = text[i];
    if (/\s/.test(ch)) break;
    if (CHINESE_END.test(ch)) {
      // `password=fake）paren9`
      if ((chinese ? /[）】」』》]/.test(ch) && /[A-Za-z\d]/.test(text[i - 1] ?? '') : wide) && i > start && /[A-Za-z\d]/.test(text[i + 1] ?? '') && !matchAt(NEXT_NAME, text, i + 1)) continue;
      break;
    }
    if (ch === '"' || ch === "'" || ch === '`' || ch === '’') {
      // `O'Neil1`, `ab"cd`: a quote inside a word.
      if ((ch === "'" || ch === '’' || chinese) && LETTER_OR_DIGIT.test(text[i - 1] ?? '') && i > start && LETTER_OR_DIGIT.test(text[i + 1] ?? '')) continue;
      if (i > start && /[\w$@#%^+!]/.test(text[i - 1]) && /[\w$@#%^+]/.test(text[i + 1] ?? '') && !matchAt(FIELD_NAME, text, i)) continue;
      break;
    }
    if (ch === '\\' && /^\\+["'`]/.test(text.slice(i, i + 9))) break;
    if (ch === ',' || ch === ';') {
      const next = text[i + 1] ?? ' ';
      if (/[\s"'`“‘)}\]]/.test(next) || CHINESE_END.test(next)) break;
      if (!(wide && !chinese) && matchAt(NEXT_KEY, text, i)) break;
    } else if (!wide) {
      if (ch === '&') break;
      if (ch in open) open[ch] += 1;
      else if (ch in BRACKETS) {
        if (open[BRACKETS[ch]] === 0) break;
        open[BRACKETS[ch]] -= 1;
      }
    }
  }
  return i;
}

const KEY_AT_END = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY})["'*]{0,2}(?:[ \\t]*(?::=|=>|={1,3}|[:：＝是为]))?$`, 'i');

const KEY_THEN_EQUALS = new RegExp(`(?:${LATIN_KEY})=`, 'i');

/** The mark before a name stays, `\\"` in one piece. */
function beforeMark(text, name) {
  if (NAME_CHAR.test(text[name - 1])) return name;
  let at = name - 1;
  if (/["'`]/.test(text[at])) while (at > 0 && name - at < 9 && text[at - 1] === '\\') at -= 1;
  return at;
}

/** The first name with `:` or `=` after it from `start` to `end`, else `end`. */
export function firstKeyIn(text, start, end) {
  const value = text.slice(start, end);
  const key = NAME_IN_VALUE.exec(value);
  if (!key) return end;
  const name = nameStart(value, key.index);
  return name > 1 ? start + beforeMark(value, name) : end;
}
const NAME_IN_VALUE = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY})(?:\\\\*["'\x60*]){0,2}(?:[:：＝]|=(?!=)|==(?=[A-Za-z"'])|[是为](?=[!-~]))`, 'i');

const NAMED = new RegExp(NAME_IN_VALUE.source.replace('{0,2}(?:', '{0,2}[ \\t]*(?:'), 'gi');

const OPTION = new RegExp(`(?:${LATIN_KEY})$`, 'i');

/** `x|token:"y"`, `x(token = y`: the name before the next value is not part of this one. */
export function beforeNextKey(text, start, end) {
  const from = Math.max(start, end - 80);
  // `x;--token “y”`: an option, its value after the space.
  const option = /[^\w-](--[\w-]*)$/.exec(text.slice(from, end));
  if (option && OPTION.test(option[1]) && /^[ \t]+\S/.test(text.slice(end, end + 20)) && end - option[1].length > start + 1) return end - option[1].length;
  const key = KEY_AT_END.exec(text.slice(from, end));
  if (!key || (!/[:：=＝>是为]$/.test(key[0]) && !/^["'*]{0,2}[ \t]*(?:[:：=＝]|[是为][ \t]*["'`“‘「『])/.test(text.slice(end, end + 20)))) return end;
  const at = from + key.index;
  // `x9密码：y`: nothing but the script changes.
  const name = HAN.test(key[0]) && LETTER_OR_DIGIT.test(text[at - 1] ?? '') ? at : nameStart(text, at, Math.max(start, at - NAME_LOOK));
  if (at - name === NAME_LOOK) return end;
  if (name <= start + 1) return end;
  return Math.max(start, beforeMark(text, name));
}

// ---- quoted values ----

/**
 * Where a value ends that `open` (`\\"`) opened before `from`: at the same quote on its line, or on one of the next
 * 64 when nothing goes on after it there. Never closed: at the end of the line, a quote with less in front of it or
 * the next name.
 */
export function escapedQuoteEnd(text, from, open) {
  const near = text.slice(from, from + BLOCK_LOOK);
  let line = near.search(/[\r\n]/);
  if (line < 0) line = near.length;
  let lines = 0;
  for (let at = near.indexOf(open), last = 0; at >= 0; at = near.indexOf(open, at + open.length)) {
    if (near[at - 1] === '\\') continue;
    if (at < line) return from + at;
    for (; last < at; last += 1) if (near[last] === '\n') lines += 1;
    if (lines > 64 || /[=:：＝(,[{][ \t]*$/.test(near.slice(Math.max(0, at - 8), at)) || !/^(?:$|[\s,;)}\]"'\\])/.test(near.slice(at + open.length, at + open.length + 1))) break;
    return from + at;
  }
  const rest = near.slice(0, line);
  const bare = new RegExp(`(?<!\\\\)${open.at(-1)}`).exec(rest)?.index ?? line;
  const end = firstKeyIn(text, from, from + bare);
  return from + text.slice(from, end).replace(/[\s,;|]+$/, '').length;
}

/** The quote at `at` with the backslashes before it: JSON in a string has 1, a layer deeper 3, 7. */
const QUOTE = /(?:\\{7}|\\{3}|\\)?["'`]|[“‘「『]/y;

/** What may follow a closing quote at once: the end, a space, a mark, a bracket. */
const AFTER_VALUE = /[\s,;.:!?)}\]>|"'`\\，。；：、！？）】」』》”’]/;

/** `'x'db_password=`: the next name and what makes it one. */
const NEXT_NAMED = new RegExp(String.raw`[\w.\u3400-\u9fff-]{0,40}?(?:${LATIN_KEY}|${CHINESE_KEY})["'\x60*]{0,2}[ \t]*(?:[:：＝]|=(?!=))`, 'iy');

/** Whether an odd number of the same quotes follows on the line: then one of them opens. */
function opensAnother(text, at, quote) {
  let odd = false;
  for (let i = at; i < text.length && i < at + QUOTE_LOOK && text[i] !== '\n'; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (text[i] === quote) odd = !odd;
  }
  return odd;
}

/**
 * Index of the closing quote for a value that starts at `start`, else -1. The first quote of the
 * kind decides: text after a quote that was never closed is not searched any further. `once` is
 * set when there was one on the line but it did not fit.
 */
function closingQuote(text, start, close, depth, lines) {
  let slashes = 0;
  let breaks = 0;
  let blank = false;
  let gap = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      slashes += 1;
      blank = false;
      continue;
    }
    if (ch === '\n') {
      if (!lines) return -1;
      breaks += 1;
      gap ||= blank;
      blank = true;
    } else if (ch === close) {
      if (slashes < depth) return -1;
      // Unescaping `depth` layers leaves an even number for a closing quote, an odd one for a
      // quote inside the value.
      const closes = close === '"' || close === "'" || close === '`' ? (slashes - depth) % (2 * depth + 2) === 0 : slashes % 2 === 0;
      if (closes) {
        const next = text[i + 1] ?? '\n';
        const letters = (close === "'" || close === '’') && /[A-Za-z]/.test(text[i - 1] ?? '') && /[A-Za-z]/.test(next);
        if (!letters || matchAt(NEXT_NAMED, text, i + 1)) {
          if (depth > 0 || close === '”' || close === '」' || close === '』') return i - depth;
          if (breaks > 0 && (gap || breaks > 64 || i - start > 4096)) {
            // Far away: only where nothing goes on after it, and not a quote that opens. Over blank lines
            // that are near a space will do, but not after `5"`.
            if (breaks <= 64 && i - start <= 4096 && AFTER_VALUE.test(next) && !/(?:[\s=:(,[{]|\s\d{1,3})$/.test(text.slice(Math.max(start, i - 8), i))) return i;
            return /[\r\n,;)}\]]/.test(next) && !/[=:(,[{]\s*$/.test(text.slice(Math.max(start, i - 8), i)) ? i : -1;
          }
          // `token="x y, secret="z"`: this one opens.
          if ((breaks > 0 ? /[=:：([{]\s*$/ : /[\w\u3400-\u9fff\"'`*”」][ \t]*[=:：＝是为][ \t]*$/).test(text.slice(Math.max(start, i - 8), i)) && !AFTER_VALUE.test(next)) return -1;
          // `"x y"（旧）`: a mark on the outside and none on the inside.
          if (!/[\w\u3400-\u9fff]/.test(next) && !/\s/.test(text[i - 1])) return i;
          return AFTER_VALUE.test(next) || /^\S{1,200}$/.test(text.slice(start, Math.min(i, start + 201))) || !opensAnother(text, i + 1, close) ? i : -1;
        }
      }
      blank = false;
    } else if (OPENERS[close] !== close && ch === OPENERS[close]) {
      return -1; // `“aaa … “bbb”`
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
      blank = false;
    }
    slashes = 0;
  }
  return -1;
}

const FENCE = /(?:`{3,20}[\w+-]{0,20}|~{3,20}[\w+-]{0,20}|<pre(?:[ \t][^<>\r\n]{0,200})?>)[ \t]*\r?\n/iy;
/** What closes the block that `fence` opens: as many marks or more. */
const fenceEnd = (fence) => (fence[0] === '<' ? '</pre>' : /^(?:`+|~+)/.exec(fence)[0]);
const BLOCK_LOOK = 4000;
/** `DB_PASSWORD=` with nothing after it on the line: its value is below. */
const NAME_ALONE = new RegExp(String.raw`[\w.\u3400-\u9fff-]{0,40}?(?:${LATIN_KEY}|${CHINESE_KEY})["'\x60*]{0,2}[ \t]*(?:[:：＝=是为]|is)[ \t]*(?=[\r\n]|$)`, 'iy');
/** A name at the end of a line, with its value on the lines below: `x api_key:`, also with the fence or the `|` after it. */
const NAME_LAST = new RegExp(String.raw`(?:^|[\s,;"'\x60*(|>，。；：、（【“‘「])(["'\x60*]{0,3}[\w.\u3400-\u9fff-]{0,40}?(?:${LATIN_KEY}|${CHINESE_KEY})["'\x60*]{0,2}[ \t]*(?:=>|[:：＝=是为]|is)[ \t]*(?:(?:\x60{3,20}|~{3,20})[\w+-]{0,20}|[|>][+-]?)?[ \t]*)$`, 'i');

/**
 * `password: load(x , api_key:` and a value below: what goes up to the end of its line ends before a name
 * that has its value on the next one. Else `to`.
 */
function beforeLastName(text, from, to) {
  if (!matchAt(/[ \t]*(?:\r?\n\s*\S|(?:\\+r)?\\+n)/y, text, to)) return to;
  const near = text.slice(Math.max(from, to - NAME_LOOK), to);
  const name = NAME_LAST.exec(near.slice(near.lastIndexOf('\n') + 1))?.[1];
  if (!name) return to;
  const at = to - near.length + near.lastIndexOf(name);
  const value = text.slice(from, at).trimEnd();
  return HAS_TEXT.test(value.slice(0, VALUE_LOOK)) ? from + value.length : to;
}

/**
 * The value in the block of code that opens at `at`: its index, -1 when the block has none, undefined
 * when there is no block. Only the first line with something on it counts: one word or one text in
 * quotes, alone in the block or like a secret. All else is code: `npm run reset`. A line
 * with a word like a random string goes whole, see `hasRandomWord`.
 */
function valueInFence(text, at, strong) {
  const fence = matchAt(FENCE, text, at);
  if (!fence) return undefined;
  const limit = Math.min(text.length, at + BLOCK_LOOK);
  let start = -1;
  let lines = 0;
  let last = 0;
  let closed = false;
  for (let i = at + fence.length; i < limit && !closed;) {
    let end = text.indexOf('\n', i);
    if (end < 0 || end > limit) end = limit;
    const from = i + matchAt(/[ \t]*(?:>[ \t]*)*/y, text, i).length;
    closed = text.startsWith(fenceEnd(fence), from);
    if (!closed && from < end && /\S/.test(text.slice(from, end))) {
      if (start < 0) start = from;
      lines += 1;
      last = end;
    }
    i = end + 1;
  }
  if (start < 0 || matchAt(NAME_ALONE, text, start)) return -1;
  const open = matchAt(QUOTE, text, start);
  const from = start + open.length;
  const close = open ? closingQuote(text, from, CLOSERS[open.at(-1)], open.length - 1, true) : -1;
  if (close > from && close < last) {
    const rest = text.slice(close + open.length, last);
    if (!/^[ \t]*(?:[\r\n]|$)/.test(rest)) return -1;
    return looksSecret(text.slice(from, close), 8) || /^\d{8,}$/.test(text.slice(from, close)) || (strong && !(closed && rest.trim())) ? start : -1;
  }
  const line = /^[^\r\n]*/.exec(text.slice(start, last))[0].trim();
  if (/\s/.test(line) && !(open && close < 0)) return -1;
  return looksSecret(line, 8) || /^\d{8,}$/.test(line) || (strong && !(closed && lines > 1)) ? start : -1;
}

const RANDOM_LONG = /(?=[A-Za-z]*\d)[A-Za-z\d]{20}/;

/**
 * Whether `line`, one from a block of code, has a word like a random string. By the measure for the
 * argument of a call, with the marks of a password in it. In a word alone on the line 8 characters
 * with a letter and a digit will do. Of a path or a URL only a long one.
 */
function hasRandomWord(line) {
  if (!/\d/.test(line)) return false;
  const runs = line.match(/[!#-&*+\-./\d?@A-Z\\^_a-z~]+/g) ?? [];
  if (runs.length === 1 && /^(["'`]?)[^"'`]+\1$/.test(line) && line.length - runs[0].length <= 2 && !/^(?:~|\.{1,2})?\//.test(runs[0]) && looksSecret(runs[0], 8)) return true;
  return runs.some((run) => (/^(?:~|\.{1,2})?\//.test(run) ? RANDOM_LONG.test(run)
    : (run.match(/[\w$!#%^&*+~?]+/g) ?? []).some((part) => hasRandomPart(part.replace(/[^\w$]/g, '_')))));
}

/** Whether the text at `from` starts like a sentence; `the first-time login` and `a isn't` do too. */
const startsSentence = (text, from) => matchAt(SENTENCE, text.slice(from, from + NAME_LOOK).replace(/(?<=[A-Za-z])['’-](?=[A-Za-z])/g, 'a'), 0) !== '';

/** Whether a word of the quoted text at `from` looks like a secret, on any of its lines. */
function hasSecretWord(text, from, close, depth) {
  const end = closingQuote(text, from, close, depth, true);
  return end > from && (end - from > BLOCK_LOOK || text.slice(from, end).split(/\s+/).some((word) => isMixed(word, 6) || /^\d{8,}$/.test(word)));
}

/** Letters only: no digit and no mark in or before it. */
const isPlainWord = (word) => /^[("'“‘]*[A-Za-z]+(?:['’-][A-Za-z]+)*[.,;:!?)"'”’\\]*$/.test(word);

/** Whether the quoted text at `from` has plain words only. */
function isPlainProse(text, from, close, depth) {
  const end = closingQuote(text, from, close, depth, true);
  return end < 0 || (end - from <= BLOCK_LOOK && text.slice(from, end).trim().split(/\s+/).every(isPlainWord));
}

/** What a note on the line of the name may have besides plain words: `8-64 characters`, `docs/setup.md`, `db_password`, code. */
const NOTE_PART = /`[^`]*`|(?<![\w$@#%^&*!.])(?:v?\d{1,3}(?:\.\d{1,3}){1,3}|#\d{1,6}|(?:version|section|chapter|page|step|line|issue|pr|item|part)[ \t]+\d{1,4})(?![\w$@#%^&*!]|\.\d)|(?:https?:\/\/|\.{0,2}\/)\S*|(?<![\w$@#%^&*!])(?:\d{1,3}(?:[ \t]*(?:[-–~]|to|or)[ \t]*\d{1,3})?\+?[ \t-]*(?:characters?|chars?|digits?|letters?|symbols?|numbers?|bits?|bytes?|words?|days?|hours?|minutes?|seconds?|times?|steps?|uppercase|lowercase)|\d{1,2}(?:st|nd|rd|th)|[A-Za-z_][A-Za-z_]*(?:[._/-][A-Za-z_]+)+(?:\(\))?)(?![\w$@#%^&*!])/gi;

/**
 * `password: the Zq7fakeA9`: a value that starts with a word of a sentence goes up to the end of its clause when
 * one of its words is not plain, the fields after it stay. Index of its end, `at` when it is a note.
 */
function sentenceEnd(text, at, kind, { strong, breaks, stop }) {
  const open = text[at] === '<' && PLACEHOLDER.test(text.slice(at, at + NAME_LOOK)) ? 1 : 0;
  if (!open && !matchAt(SENTENCE_WORD, text, at)) return at;
  let line = matchAt(/(?:[^\r\n"]|"(?!\s*(?:[,}\]:]|$)))*/y, text.slice(at, Math.max(at, Math.min(stop, at + BLOCK_LOOK))), 0);
  if (open) line = line.slice(0, (line.indexOf('>') + 1) || line.length);
  const field = NEXT_FIELD.exec(line);
  if (field) line = line.slice(0, field.index);
  const read = line.replace(NOTE_PART, (part) => (hasRandom(part) ? part : ' '.repeat(part.length)));
  let last = -1;
  for (const word of read.matchAll(/[^\s，。；：、！？（）【】《》<>|]+/g)) {
    const plain = word[0].replace(/[\u3400-\u9fff]+/g, '');
    if (!/[A-Za-z\d]/.test(plain) || isPlainWord(plain)) continue;
    if (/^[(]*[A-Za-z]+-\d{1,4}[.,;:!?)]*$/.test(plain)) continue; // `SHA-256`
    if (/^[(]*[A-Za-z\d/-]+[.,;:!?)]*$/.test(plain) && plain.split(/[^A-Za-z\d]+/).every((part) => !/^\d+$/.test(part) && !isMixed(part, 6))) continue; // `mp3/wav`
    if (!strong || breaks > 0 ? hasRandom(plain) || (kind.lone && /^\d{8,}$/.test(plain)) : true) last = word.index + word[0].length;
  }
  if (last < 0) return at;
  if (open) return at + line.length;
  const end = last - /[.,;:!?)}\]]*$/.exec(line.slice(0, last))[0].length;
  if (line[end] === ')' && line.slice(0, end).split('(').length > line.slice(0, end).split(')').length) return at + end + 1;
  return at + end + (end < last ? 0 : matchAt(/(?:[ \t]+[A-Za-z]+(?![\w:=]))*/y, line, end).length);
}
const SENTENCE_WORD = new RegExp(`${SENTENCE.source.slice(0, SENTENCE.source.indexOf('[ \\t]+'))}[ \\t]+(?=\\S)`, 'iy');
const NEXT_FIELD = /[,;][ \t]*["'“]?[A-Za-z_\u3400-\u9fff][\w.\u3400-\u9fff-]{0,40}["'”]?[ \t]*(?:[:：＝]|=(?!=))|[ \t]+(?:#|\/\/)[ \t]/;

/** What is left of a value right before the mark of a cut, as Slate, Strata and DSH write it: `…`, `...`, `[...]`, `… [truncated]`, `[output truncated; …]`, `...[output excerpt truncated]`, `… [cut 9 more characters (answer size limit)]`. */
const BEFORE_CUT = /[\w$!#%^&*+~?@.-]{4,40}?(?=[ \t]?(?:…|\.{3}(?!\.))|\s{0,3}(?:… ?|\.{3})?\[(?:\.{3}\]|(?:output (?:excerpt )?)?truncated|cut [\d,]+ more characters))/y;

/** `password: str = "x"`: the type and the `=` after it. */
const TYPE_NAME = String.raw`(?:string|number|boolean|bool|str|int|integer|bytes|buffer|any|unknown|object|text|none|null|undefined|secretstr|secretstring|(?:promise|optional|array|readonly|partial|record|list|union|maybe|option|final|annotated)(?:<[^\r\n<>]{1,80}>|\[[^\r\n]{1,80}?\]))(?:\[\])?\??`;
const TYPED = new RegExp(String.raw`${TYPE_NAME}(?:[ \t]*\|[ \t]*${TYPE_NAME})*[ \t]*=(?![=>])[ \t]*`, 'iy');

/**
 * The texts in quotes that look like random strings in the list or the object at `at`: `[from, to]` for each.
 * `seen` is the last look that found none, with the brackets it went through: from one of those in its first
 * half there is nothing either. So names in names (`{"token":{"token":{`) do not read the same text again.
 */
function randomIn(text, at, seen) {
  if (at <= seen.last && seen.brackets.has(at)) return [];
  const near = text.slice(at, at + 2 * BLOCK_LOOK);
  const brackets = new Set();
  const found = [];
  let depth = 0;
  let list = false;
  for (let i = 0; i < near.length; i += 1) {
    const ch = near[i];
    if (ch === '[' || ch === '{') {
      brackets.add(at + i);
      depth += 1;
      list = ch === '[';
    } else if (ch === ']' || ch === '}') {
      depth -= 1;
      if (depth === 0) break;
    } else if (ch === '"' || ch === "'" || ch === '`') {
      const slashes = /\\*$/.exec(near.slice(Math.max(0, i - 8), i))[0].length;
      const end = closingQuote(near, i + 1, ch, slashes, false);
      if (end < 0) break;
      const value = near.slice(i + 1, end);
      const next = end + slashes + 1;
      if (!/^\s*:/.test(near.slice(next, next + 20)) && !value.includes(MARK) && (hasRandom(value) || (list && looksSecret(value, 8) && !/[/(]/.test(value)))) found.push([at + i + 1, at + end]);
      i = next - 1;
    } else if (ch === ';' || (depth === 0 && !/\s/.test(ch))) break;
  }
  if (!found.length) Object.assign(seen, { last: at + BLOCK_LOOK, brackets });
  return found;
}

/** After a word in the brackets of `password=>(…)`: it is called, a field, or the arguments of a function. */
const IN_CODE = /[ \t]*(?:[(:]|=(?!=)|[)\]}][ \t]*(?:=>|\(|\??\.[\w$]+\()|,[^()\r\n]{0,200}\)[ \t]*=>)/y;

/** What can open marks around a value. */
const MARKED = /[<([{（【《*_~"'\\|#>\-+•\d]/;
const TAG = /<([a-z][a-z1-6]*)(?:[ \t][^<>\r\n]{0,200})?>[ \t]*/iy;
/** Of a list, a box to tick, a quote, a table, a comment. */
const LINE_MARK = /(?:[-*+•]|\d{1,2}[.)、])[ \t]+(?:\[[ xX]?\][ \t]+)?|\[[ xX]?\][ \t]+|>[ \t]*(?=[^\s>])|[|#][ \t]+/y;
const PAIR = /\*{1,3}|_{1,2}|~~(?!~)|[([{（【《<]/y;
/** Two quotes in a row, a quote in the other one, three of them over several lines. */
const QUOTES = /"{3}[ \t]*(?:\r?\n\s*)?|'{3}[ \t]*(?:\r?\n\s*)?|(?:\\?"){2}|''|'"|"'/y;
const CLOSING_MARK = { '(': ')', '[': ']', '{': '}', '（': '）', '【': '】', '《': '》', '<': '>' };

/** Whether a word of `text` looks like a random string, by the measure for the argument of a call. */
const hasRandom = (text) => /\d/.test(text) && text.split(/\s+/).some((word) => !/[/(]/.test(word) && (word.match(/[\w$!#%^&*+~?@]+/g) ?? []).some((part) => hasRandomPart(part.replace(/[^\w$]/g, '_'))));

/**
 * The value at `at` in marks that are not part of it: `<b>x</b>`, `("x")`, `**「x」**`, `""x""`, `- [ ] x`,
 * without them, else undefined. What looks like a random string goes everywhere. On a line below the name of a
 * password one word goes, or one text in quotes; in quotes on the same line as well.
 */
function valueInMarks(text, at, kind, { strong, strict, breaks, separator }) {
  if (matchAt(FENCE, text, at)) return undefined;
  let from = at;
  const closers = [];
  let listed = false; // `- `, `# `: marks of the line, nothing closes them
  for (let i = 0; i < 4; i += 1) {
    const line = closers.length ? '' : matchAt(LINE_MARK, text, from);
    if (line) {
      listed = true;
      from += line.length;
      continue;
    }
    const tag = matchAt(TAG, text, from);
    if (tag && matchAt(HTML_NAME, text, from)) {
      closers.push('</');
      from += tag.length;
      continue;
    }
    if (text[from] === '<' && HTML_TAG.test(text.slice(from, from + 12))) return undefined;
    const pair = matchAt(PAIR, text, from);
    if (!pair) break;
    closers.push(CLOSING_MARK[pair] ?? pair);
    from += pair.length;
  }
  const marked = listed || closers.length > 0;
  const named = /[是为]|is/i.test(separator);
  const quotes = matchAt(QUOTES, text, from);
  const open = quotes || matchAt(QUOTE, text, from);
  if (open) {
    if (!marked && !quotes && open.length === 1) return undefined;
    const start = from + open.length;
    const near = text.slice(start, start + BLOCK_LOOK);
    if (!/^[^\s"'`,:;)}\]>]/.test(near) || near.startsWith(MARK)) return undefined;
    let length;
    if (quotes) {
      const close = [...quotes.trim()].reverse().join('').replace(/"\\/g, '\\"');
      length = near.indexOf(close);
      if (length > 0 && close.length === 2 && ((length > 200 && /\n[ \t]*\r?\n/.test(near.slice(0, length))) || LETTER_OR_DIGIT.test(near[length + 2] ?? ''))) length = -1;
    } else {
      length = closingQuote(near, 0, CLOSERS[open.at(-1)], open.length - 1, true);
      // Over a blank line: up to the quote right before the mark around it.
      if (length < 0 && closers.length && closers.at(-1) !== '</') length = near.indexOf(CLOSERS[open.at(-1)] + closers.at(-1));
      else if (length < 0 && closers.length) length = near.indexOf(`${CLOSERS[open.at(-1)]}</`);
      // Never closed: up to the mark around it, or the end of the line.
      if (length < 0 && marked) {
        const line = /^[^\r\n]*/.exec(near)[0];
        const end = closers.length ? line.indexOf(closers.at(-1)) : -1;
        length = (end < 0 ? line : line.slice(0, end)).trimEnd().length;
        const ends = end > 0 || (closers.length > 0 && near.includes(closers.at(-1)));
        if (!hasRandom(near.slice(0, length)) && !(kind.lone && /^\d{8,}(?=\D|$)/.test(near)) && !(strong && breaks > 0 && ends)) return undefined;
      }
    }
    if (length <= 0) return undefined;
    const value = near.slice(0, length).trimEnd();
    if (!HAS_TEXT.test(value) || value.startsWith(MARK)) return undefined;
    // `{"type": "string"}`: a name.
    if (/^\\*["'`]?\s*[:：]/.test(near.slice(length + open.length - 1))) return undefined;
    const random = hasRandom(value) || (looksSecret(value, 8) && !/[/(]/.test(value));
    if (!random && !((kind.token || kind.lone) && /^\d{8,}(?=\s|$)/.test(value))) {
      if (!marked && !quotes) return undefined;
      if (!strong || strict || isCount(kind, value, true)) return undefined;
      if (closers.length === 0 && listed) return undefined;
      // `password=<code>"x"</code>`, not `={"x"}`.
      const tight = /^[=＝]$/.test(separator) && closers.every((mark) => !/[}\]]/.test(mark));
      if (breaks === 0 && ((closers.length > 0 && !tight) || (/\n/.test(value) && quotes.trim().length !== 2))) return undefined;
      if (/\n/.test(value) && breaks > 1 && !kind.chinese && startsSentence(text, start)) return undefined;
      if (named && !kind.chinese) return undefined;
    }
    return { from: start, to: start + value.length };
  }
  if (!marked) return undefined;
  if (breaks === 0 && !listed && !named) return undefined;
  let line = matchAt(/[^\r\n]{1,1000}/y, text, from);
  let close = closers.length ? line.indexOf(closers.at(-1)) : -1;
  if (line.startsWith(MARK)) return undefined;
  if (closers.length && close < 0 && line) {
    // Closed on another line: all of it, or the first line when a blank one comes before that.
    const near = text.slice(from, from + VALUE_LOOK);
    close = near.indexOf(closers.at(-1));
    if (close > 0 && near.slice(0, close).includes('<')) return undefined;
    if (close > 0 && /\n[ \t]*\r?\n/.test(near.slice(0, close))) close = line.length;
    else line = near;
  }
  if (closers.length && close <= 0) return undefined;
  const inner = (close < 0 ? /^[^\s|，。；、]*/.exec(line)[0] : line.slice(0, close)).trimEnd();
  if (!HAS_TEXT.test(inner) || inner.startsWith(MARK) || /[:：]$/.test(inner) || stays(inner, 0, kind)) return undefined;
  if (!hasRandom(inner) && !(kind.lone && /^\d{8,}(?=\s|$)/.test(inner))) {
    if (!strong || strict || breaks === 0 || listed || GROUP_WORD.test(inner) || /^\d{1,3}$/.test(inner)) return undefined;
    if (CHINESE_ONLY.test(inner) && isNoteText(inner, '忘记')) return undefined;
    const words = closers[0] === '</' && !/[:：.?!。？！]$/.test(inner) && !startsSentence(inner, 0) && !matchAt(INSTRUCTION, text, from) && !matchAt(LENGTH, inner, 0) && !UI_TEXT.test(inner);
    if (/\s/.test(inner) && !words && !(kind.chinese && HAN.test(/^\S+/.exec(inner)[0]) && !isNoteText(/^\S+/.exec(inner)[0], '忘记'))) return undefined;
  }
  return { from, to: from + inner.length };
}
/** The text of a button or a label. */
const UI_TEXT = /^(?:Add|Change|Check|Choose|Click|Close|Confirm|Copy|Create|Edit|Enter|Forgot|Go|Hide|New|Note|Old|Open|Optional|Pick|Press|Repeat|Required|Reset|Save|Select|Send|Set|Show|Sign|Tap|Type|Update|View)\s+[A-Za-z]/;
const HTML_NAME = /<(?:a|b|big|center|code|dd|del|div|dt|em|font|h[1-6]|i|ins|kbd|label|li|mark|p|q|s|samp|small|span|strong|sub|sup|td|th|tt|u|var)(?![\w-])/iy;

/** Whether the item of a list at `at` can be a value: one word or one text in quotes and no more, or like a secret. */
function isItem(text, at, strong) {
  const line = matchAt(/[^\r\n]{1,1000}/y, text, at).trimEnd();
  const open = matchAt(QUOTE, text, at);
  if (open) {
    const from = at + open.length;
    const close = closingQuote(text, from, CLOSERS[open.at(-1)], open.length - 1, true);
    if (close < 0) return strong;
    return looksSecret(text.slice(from, close), 8) || (strong && /^[ \t]*(?:[\r\n]|$)/.test(text.slice(close + open.length, close + open.length + NAME_LOOK)));
  }
  return looksSecret(/^\S*/.exec(line)[0], 8) || (strong && !/\s/.test(line));
}

/** `"x y, "next": 1`: a quote that was left out, by the field after it. The comma, else -1. */
function beforeField(text, from, quote) {
  let i = from;
  while (i < text.length && i < from + QUOTE_LOOK && text[i] !== '\n' && text[i] !== quote) i += 1;
  if (text[i] !== quote || !matchAt(FIELD_NAME, text, i)) return -1;
  while (i > from && /[ \t]/.test(text[i - 1])) i -= 1;
  return text[i - 1] === ',' ? i - 1 : -1;
}

/** End of the text before the next quote from `at` on, else -1. In `\"x` and `O'Neil` it is part of the text. */
function nextQuote(text, from, at, quote) {
  const limit = Math.min(text.length, from + QUOTE_LOOK);
  let end = -1;
  for (let i = at; i < limit && text[i] !== '\n'; i += 1) {
    if (text[i] !== quote) continue;
    if (text[i - 1] !== '\\' && !(LETTER_OR_DIGIT.test(text[i - 1]) && LETTER_OR_DIGIT.test(text[i + 1] ?? ''))) {
      while (i > from && /[ \t]/.test(text[i - 1])) i -= 1;
      return i;
    }
    end = i + 1;
  }
  return end < 0 ? -1 : end + matchAt(/[^\s,;)}\]]{0,1000}/y, text, end).length;
}

/** Whether a `"` follows on the line. `stops.line`: where the last look ended. */
function hasQuoteAhead(text, from, stops) {
  let i = stops.line ?? 0;
  if (i < from) {
    for (i = from; i < text.length && text[i] !== '\n' && text[i] !== '"';) i += 1;
    stops.line = i;
  }
  return text[i] === '"' && i < from + QUOTE_LOOK;
}

/** The `"` on the line that closes a text opened before `from`: not `x"y`, not one of a pair. Else -1. */
function outerQuote(text, from) {
  const limit = Math.min(text.length, from + QUOTE_LOOK);
  let paired = false;
  for (let i = from; i < limit && text[i] !== '\n' && text[i] !== '\r'; i += 1) {
    if (text[i] !== '"' || (i > from && text[i - 1] === '\\')) continue;
    const after = text[i + 1] ?? '';
    if (i > from && /\w/.test(text[i - 1]) && /\w/.test(after)) continue;
    if (paired) paired = false;
    else if (i > from && /[\s(=:[{,]/.test(text[i - 1]) && /\S/.test(after)) paired = true;
    else return i;
  }
  return -1;
}

/**
 * Whether the text ends on this line without another quote of the kind; after a curly quote a `"`
 * ends it too: `"password=“x", …`. `stops` has where the last look for each quote ended: without it
 * a line of open quotes is gone through once for each of them.
 */
function isCutOff(text, from, close, stops) {
  let i = stops[close] ?? 0;
  if (i < from) {
    const curly = OPENERS[close] !== close;
    for (i = from; i < text.length; i += 1) if (text[i] === '\n' || text[i] === close || (curly && text[i] === '"')) break;
    stops[close] = i;
  }
  return i === text.length && from < text.length && !text.startsWith(MARK, from);
}

/**
 * Tells whether a position is inside a quoted text of its line, for positions that only grow.
 * Then the quote after `密码：` in `"请输入密码："，…` ends that text and opens no value.
 */
function quoteTracker(text) {
  let at = 0;
  let odd = {};
  return (position, open) => {
    for (; at < position; at += 1) {
      const ch = text[at];
      if (ch === '\n') odd = {};
      else if (ch === '"' || ch === "'" || ch === '`') {
        if (ch === "'" && /\w/.test(text[at - 1] ?? '') && /\w/.test(text[at + 1] ?? '')) continue;
        let slashes = 0;
        while (slashes < 8 && text[at - 1 - slashes] === '\\') slashes += 1;
        const quote = '\\'.repeat(slashes) + ch;
        odd[quote] = !odd[quote];
      }
    }
    return Boolean(odd[open]);
  };
}

const LABEL_NEXT = /[\s,;:)\]}>，。；：、！？）】」]|\/>/y;

// ---- numbers in JSON ----

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?=\s*(?:[,}\]]|$))/y;
const LITERAL = /(?:true|false|null)(?=\s*(?:[,}\]]|$))/y;
const JSON_STRING = /"(?:[^"\\\r\n]|\\[^\r\n])*"/y;

/**
 * The value of `"password": 12345` or `"password": [1, 2]` with every number as `"[REDACTED]"`, for
 * JSON that still parses; in a list the strings that look like a secret go too. `{ end, value }`, or
 * undefined when it is no such value. Up to the first object in a list: its names speak for themselves.
 */
function redactNumbers(text, start, quote, kind) {
  const hidden = `${quote}${MARK}${quote}`;
  const one = (at) => {
    const number = matchAt(NUMBER, text, at);
    return number && { end: at + number.length, value: isCount(kind, number, false) ? number : hidden };
  };
  if (text[start] !== '[') return one(start) || undefined;
  let value = '';
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    const item = one(i);
    if (item) {
      value += item.value;
      i = item.end;
      continue;
    }
    const kept = matchAt(LITERAL, text, i) || (ch === '"' ? matchAt(JSON_STRING, text, i) : '') || (/[[\],\s]/.test(ch) ? ch : '');
    if (!kept) return ch === '{' ? { end: i, value } : undefined;
    const inner = kept.slice(1, -1);
    value += ch === '"' && looksSecret(inner, 6) && !/^[A-Za-z_-]+[:=|]/.test(inner) && !isCount(kind, inner, true) && inner !== MARK ? hidden : kept;
    i += kept.length;
    if (ch === '[') depth += 1;
    else if (ch === ']' && (depth -= 1) === 0) break;
  }
  return { end: i, value };
}

// ---- the names ----

const SEPARATOR = /\s*(?::=|=>|[:：]|[=＝](?!=|~(?:\s|$)))\s*/y;
/** Words between the name and a value that looks like one: `is:`, `(temporary):`, `改成`, `→`. */
const PHRASE = /[ \t]+is[ \t]*[:：][ \t]*|[ \t]*[是为][:：][ \t]*|[ \t]*[(（][^()（）\r\n]{1,30}[)）][ \t]*[:：=＝](?!=)[ \t]*|[ \t]*已?(?:改|换|设|设置|重置|更新|更换|修改)(?:成|为)[ \t]*[:：]?[ \t]*(?=[!-~“‘「『])|[ \t]*→[ \t]*|[ \t]+->[ \t]+|[ \t]+(?:changed|set|reset|updated)[ \t]+to[ \t]*:?[ \t]+|[ \t]+for[ \t]+[\w.-]{1,30}[ \t]*[:：][ \t]*/iy;
const KEEPS_WIDE = /(?:api[_-]?key|secret|secret[_-]?access[_-]?key|[a-z\d][_-]?token|password|passwd|credential|密码|口令)$/i;

/** End of the text without spaces at `start`, quotes and brackets in it included. */
function runEnd(text, start, stop) {
  let i = start;
  for (; i < stop; i += 1) {
    const ch = text[i];
    if (/[\s，。；]/.test(ch)) break;
    if ((ch === ',' || ch === ';') && !LETTER_OR_DIGIT.test(text[i + 1] ?? '')) break;
    if (/["'`]/.test(ch) && i > start && /[,}\]:]/.test(text[i + 1] ?? '') && !text.slice(start, Math.min(i, start + 8)).includes(ch)) break;
  }
  return i;
}
const HAS_TEXT = /[\p{L}\p{N}]/u;

const OPENING = { '）': '（', '】': '【', '」': '「', '』': '『', '》': '《', '”': '“' };

/**
 * End of the last word that belongs to a value at `start`, marks in it or not: `x》y`, `：x`. A
 * sentence mark with no ASCII letter or digit after it ends the value (`x，然后`), and so does a
 * bracket that opens before the name (`（密码：x）后面`).
 */
function lastWordEnd(text, start, chinese, whole, stop) {
  // The other names keep the ends they have: `token=x&user=y`. A short look, nothing may be cut.
  const limit = whole ? stop : Math.min(stop, start + VALUE_LOOK);
  let end = start;
  let before;
  for (let i = start; i < limit; i += 1) {
    const ch = text[i];
    // Nearly all characters are letters, digits or `:-_./`: none of the tests below is about them.
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) {
      end = i + 1;
      continue;
    }
    if (ch === ':' || ch === '-' || ch === '_' || ch === '.' || ch === '/') continue;
    if (/\s/.test(ch) || (chinese ? /[，。,；;、！？]/ : /["'`]/).test(ch) || (!whole && /[&\\,;)}\]"'`]/.test(ch))) break;
    if (/[，。；、！？]/.test(ch) && !/^[!-~]{0,3}[A-Za-z\d]/.test(text.slice(i + 1, i + 5))) break;
    if (ch in OPENING) {
      before ??= text.slice(Math.max(0, start - NAME_LOOK), start).split('\n').at(-1);
      if (before.lastIndexOf(OPENING[ch]) > before.lastIndexOf(ch) && !text.slice(Math.max(start, i - NAME_LOOK), i).includes(OPENING[ch])) break;
    }
    if (ch > '\x7f' && !CHINESE_END.test(ch)) end = i + 1;
  }
  return whole && end > start ? end + matchAt(/[$\\#%^&*~|+=@]*/y, text, end).length : end;
}

/**
 * `芝麻，开门`, `(x，开门)`: a value with Chinese before the mark, or in an open bracket, goes on after
 * it: up to a space, the end of the sentence or the next name. After `x9，` there is prose.
 */
function clauseEnd(text, start, end, nextNamed) {
  if (!CHINESE_END.test(text[end] ?? '') || /[。；！？]/.test(text[end])) return end;
  const value = text.slice(start, Math.min(end, start + VALUE_LOOK));
  if (!HAN.test(value) && !(/^[*_~]*[（(]/.test(value) && !/[)）]/.test(value))) return end;
  const stop = Math.min(nextNamed(end), end + QUOTE_LOOK);
  const open = [];
  for (const ch of value) if (ch in CLOSING) open.push(CLOSING[ch]);
    else if (ch === open.at(-1)) open.pop();
  let last = end;
  for (let i = end; i < stop; i += 1) {
    const ch = text[i];
    if (/[\s。；！？"'`\\<>|]/.test(ch) || (/[,;]/.test(ch) && !/[\w\u3400-\u9fff]/.test(text[i + 1] ?? ''))) break;
    if (ch in CLOSING) open.push(CLOSING[ch]);
    else if (/[)\]}）】」』》”’]/.test(ch)) {
      if (ch !== open.at(-1)) break;
      open.pop();
      last = i + 1;
    } else if (HAS_TEXT.test(ch)) last = i + 1;
  }
  return last;
}
const CLOSING = { '(': ')', '[': ']', '{': '}', '（': '）', '【': '】', '「': '」', '『': '』', '《': '》', '“': '”', '‘': '’' };

/** What the name says about its value. `name` includes what is before the key: `db_password`. */
function kindOf(name, key) {
  const chinese = HAN.test(key);
  return {
    chinese,
    camel: /[a-z][A-Z][a-z]+$/.test(name),
    token: /(?:token|令牌)$/i.test(name),
    access: /(?:access|refresh|session)[_-]?token$/i.test(name),
    password: /(?:pass(?:word|wd|phrase|code)|pwd|密码|口令)$|_pass$/i.test(name),
    directory: /^(?:pwd|PWD|Pwd)$/.test(name) && name,
    wide: KEEPS_WIDE.test(name),
    // `prevToken`, `authToken`: values as after `access_token`, but variables, calls and types of code stay.
    code: /[a-z][A-Za-z\d]*Token$/.test(name) && !/(?:access|refresh|session)Token$/i.test(name),
    // `id-token: write` in a workflow.
    permission: /^(?:id[_-])?token$/i.test(name),
    // In code and in prose about code.
    loose: /^(?:token|令牌)$/i.test(name),
    // A number of 8 digits after these is no usage: that is `tokens`, `max_tokens`.
    lone: /^(?:token|令牌|credentials)$/i.test(name),
    // `token`, `credentials`, `api key` alone are words of prose too: `token: 用完了`.
    weak: /^(?:token|credentials)$/i.test(name) || / /.test(key),
  };
}

/** Start of the name that ends at `end`; the key starts at `keyStart`. */
function nameStart(text, keyStart, floor = 0) {
  let i = keyStart;
  while (i > floor && NAME_CHAR.test(text[i - 1])) i -= 1;
  return i;
}

/** Whether the closing quote after a key has its partner right before the name. */
function hasOpeningQuote(text, keyStart, start, quote, chinese) {
  const open = OPENERS[quote.at(-1)];
  const slashes = quote.slice(0, -1);
  let i = start;
  // Before a Chinese key any text without quotes is part of the name: `"Wi-Fi 密码"`.
  if (chinese) while (i > 0 && keyStart - i < NAME_LOOK && !/["'`“”‘’「」『』\\\r\n]/.test(text[i - 1])) i -= 1;
  if (text[i - 1] !== open || text.slice(i - 1 - slashes.length, i - 1) !== slashes) return false;
  // `ok ? "请输入密码" : "取消"`
  return !/\?\s*$/.test(text.slice(Math.max(0, i - 12 - slashes.length), i - 1 - slashes.length));
}

const KEY_QUOTE = /(?:\\{7}|\\{3}|\\)?["'`]|[”’」』]/y;
/** What can follow a name that has a value. */
const AFTER_NAME = /[\s:=：＝是为已改换设重更→(（>|\\"'`”’」』*~_]/;
const EMPHASIS_BEFORE = /(?:\*{1,3}|~~|__)(?=\s*(?::=|=>|[:：=＝]))/y;
const EMPHASIS_AFTER = /(?:\*{1,3}|~~|__)[ \t]+/y;
const HTML_TAG = /^<(?:\/[a-z]|(?:a|abbr|article|aside|b|body|br|button|center|code|dd|details|div|dl|dt|em|fieldset|figure|font|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|label|legend|li|link|main|meta|nav|ol|optgroup|option|p|pre|s|script|section|select|small|span|strong|style|sub|summary|sup|svg|table|tbody|td|template|textarea|tfoot|th|thead|title|tr|u|ul|video)(?=[\s>/\\]|$))/i;
/**
 * `\n` as two characters before a space or what is redacted already: a line break in a string whose
 * quotes are not here. Right before other text it may start the value: `\nZq7fake`.
 */
const ESCAPED_SPACE = /(?:\\+[nrt])+(?:[ \t]+(?=\S)|(?=\\*["'`]?\[REDACTED\]))/y;
/** The first item of a list, not a box to tick. */
const BULLET = /(?:[-*+•]|\d{1,2}[.)、])[ \t]+(?!\[[ xX]?\])(?=\S)/y;
/** `> ` before a value, with the lines of the quote that have nothing on them. */
const QUOTED_LINE = /(?:>[ \t]*)+(?:\r?\n[ \t]*(?:>[ \t]*)*)*(?=[^\s>])/y;
const CELL = /[ \t]*\|[ \t]*(["'`]?)([^\s|"'`]+)\1[ \t]*\|/y;

/** `password="x"`, `"dbToken": "x"`, `密码：x`, `<password>x</password>`: quotes stay, values go. */
export function redactNamedValues(text) {
  return redactInStrings(text, namedValues);
}

const TABLE_LINE = /^[ \t>]*\|?[ \t]*:?-{2,}[-:| \t]*\r?$/;
/** In a table the column below a name: `| password |`, then what looks like a random string in the rows. */
function redactTables(text) {
  if (!text.includes('|') || !text.includes('--')) return text;
  const lines = text.split('\n');
  const cellsOf = (line) => {
    const front = /^[ \t>]*\|?/.exec(line)[0];
    return [front, line.slice(front.length).split('|')];
  };
  for (let i = 1; i < lines.length - 1; i += 1) {
    if (!lines[i - 1].includes('|') || !TABLE_LINE.test(lines[i])) continue;
    const names = cellsOf(lines[i - 1])[1].map((cell) => cell.length < NAME_LOOK && NAME_CELL.test(cell));
    if (!names.includes(true)) continue;
    for (let row = i + 1; row < lines.length && lines[row].includes('|'); row += 1) {
      const [front, cells] = cellsOf(lines[row]);
      lines[row] = front + cells.map((cell, n) => {
        const value = names[n] ? cell.trim().replace(/^(["'`*]{0,3})(.*?)\1$/, '$2') : '';
        const secret = value && value.length < VALUE_LOOK && !/\s/.test(value) && !value.includes(MARK) && (hasRandom(value) || (looksSecret(value, 8) && !/[/(]/.test(value)));
        return secret ? cell.replace(value, () => MARK) : cell;
      }).join('|');
      i = row;
    }
  }
  return lines.join('\n');
}
const NAME_CELL = new RegExp(`^[ \\t"'\x60*]*(?:[\\w-]*(?:${LATIN_KEY})|[\\w \\u3400-\\u9fff-]{0,20}(?:${CHINESE_KEY}))[ \\t"'\x60*]*$`, 'i');

function namedValues(source) {
  const text = redactTables(source);
  // A value that is gone can change which quotes of its line belong together.
  let before = text;
  let after = redactOnce(text);
  for (let i = 0; i < 3 && after !== before; i += 1) {
    before = after;
    after = redactOnce(before);
  }
  return after;
}

function redactOnce(text) {
  let out = '';
  let done = 0;
  const inQuotes = quoteTracker(text);
  const stops = {};
  const seenLists = { last: -1, brackets: new Set() };
  const cut = (from, last) => {
    const to = beforeLastName(text, from, last);
    out += text.slice(done, from) + MARK;
    done = to;
    KEY.lastIndex = Math.max(to, KEY.lastIndex);
  };
  // `token:token:…`: names inside one long word share its end.
  const ends = {};
  const endOf = (start, wide, chinese) => {
    const mode = `${wide}${chinese}`;
    if (!(ends[mode] - start > LONG_WORD)) ends[mode] = bareEnd(text, start, wide, chinese);
    return beforeNextKey(text, start, ends[mode]);
  };
  // Where the next name with a value starts after `from`, else the end of the text.
  let named = -1;
  const nextNamed = (from) => {
    if (named < from) {
      NAMED.lastIndex = from;
      named = NAMED.exec(text)?.index ?? text.length;
    }
    return named === text.length ? named : Math.max(from, beforeMark(text, Math.max(nameStart(text, named, Math.max(from, named - NAME_LOOK)), 1)));
  };
  // Names with a value that went whole before 0.3.6: all of its words go.
  const widen = (from, end, kind, all) => {
    const whole = kind.wide || kind.password;
    const last = beforeNextKey(text, from, lastWordEnd(text, from, kind.chinese, whole, nextNamed(Math.max(end, from + 1))));
    return clauseEnd(text, from, last > end && (whole || all || isMixed(text.slice(from, last), 6)) ? last : end, nextNamed);
  };
  // The blocks of code below the names of passwords: a line with a word like a random string goes whole.
  // In the other lines the names have their turn as everywhere. `block` is the next line to look at.
  let block = 0;
  let blockEnd = 0;
  const closings = {};
  const openBlock = (at) => {
    const fence = matchAt(FENCE, text, at);
    const from = at + fence.length;
    const mark = fenceEnd(fence);
    const known = closings[mark];
    if (!known || from > known.at) {
      const closing = new RegExp(`^[ \\t]*(?:>[ \\t]*)*${mark}`, 'gm');
      closing.lastIndex = from;
      closings[mark] = { at: closing.exec(text)?.index ?? text.length };
    }
    if (from >= blockEnd) block = from;
    blockEnd = Math.max(blockEnd, closings[mark].at);
  };
  const hideInBlock = (upTo) => {
    while (block < blockEnd && block <= upTo) {
      const newline = text.indexOf('\n', block);
      const end = newline < 0 || newline > blockEnd ? blockEnd : newline;
      // Indentation and the marks of a quote stay.
      const from = block + matchAt(/[ \t]*(?:>[ \t]*)*/y, text, block).length;
      block = end + 1;
      if (done >= end) continue;
      const line = text.slice(Math.max(from, done), end).trimEnd();
      if (!hasRandomWord(line)) continue;
      const start = Math.max(from, done);
      const quote = /^(["'`])[^"'`]+\1$/.exec(line)?.[1].length ?? 0;
      const name = NAME_LAST.exec(line.slice(-NAME_LOOK))?.[1] ?? '';
      const last = name && !hasRandomWord(name) ? line.slice(0, line.length - name.length).trimEnd().length : line.length - quote;
      if (last <= quote) continue;
      out += text.slice(done, start + quote) + MARK;
      done = start + last;
    }
  };
  // The word the last name was in: `密码是密码是…` is one word, gone back through once.
  let word = 0;
  let wordEnd = -1;
  KEY.lastIndex = 0;
  for (let m = KEY.exec(text); m; m = KEY.exec(text)) {
    const key = m[0];
    let at = m.index + key.length;
    const next = text[at];
    if (blockEnd > block) {
      hideInBlock(m.index);
      if (done > m.index) {
        KEY.lastIndex = done;
        continue;
      }
    }
    // Most names are words of a sentence: go on at once.
    if (next === undefined || !AFTER_NAME.test(next) || (next === '_' && /\w/.test(text[at + 1] ?? '') && text[at + 1] !== '_')) continue;

    const back = nameStart(text, m.index, Math.max(wordEnd, 0));
    const begin = back === wordEnd ? word : back;
    word = begin;
    wordEnd = m.index;
    if (text.startsWith('://', begin - 3)) continue; // `https://token:x@host` is up to the rules for URLs
    const name = text.slice(Math.max(begin, at - 60), at);
    if (/^oldpwd$/i.test(name)) continue; // the directory before, in the output of `env`
    const kind = kindOf(name, key);
    if (next === '>' && text[begin - 1] === '<') {
      const end = text.indexOf('<', at + 1);
      if (end > at + 1 && text.startsWith(`</${name}>`, end)) {
        const value = text.slice(at + 1, end).trim();
        if (value && !value.startsWith(MARK) && !isCount(kind, value, false) && standIn(value, 0) !== value) cut(at + 1, end);
      }
      continue;
    }
    const quote = matchAt(KEY_QUOTE, text, at);
    if (quote && hasOpeningQuote(text, m.index, begin, quote, kind.chinese)) at += quote.length;
    else {
      at += matchAt(EMPHASIS_BEFORE, text, at).length;
      // `**密码**是 x`: only before what looks like a random string.
      const marks = matchAt(/(?:\*{1,3}|~~|__)(?=[ \t]*(?:[是为]|is[ \t\r\n]))/y, text, at);
      const rest = marks ? text.slice(at + marks.length, at + marks.length + VALUE_LOOK).replace(/^[ \t]*(?:[是为]|is)\s*/, '') : '';
      const word = rest.split('\n', rest.search(/```|~~~|<pre/i) >= 0 ? 3 : 2).join('\n').replace(/<\/?[a-z][^<>\n]{0,40}>|[()（）]/gi, ' ');
      if (hasRandom(word) || looksSecret(matchAt(BEFORE_CUT, rest, 0), 4)) at += marks.length;
    }

    let separator = matchAt(SEPARATOR, text, at);
    let tight = separator === '=' || separator === '＝';
    let loose = 0; // how long a value without quotes must be when only words lead to it
    const compared = separator ? '' : matchAt(/[ \t]*={2,3}[ \t]*/y, text, at);
    if (compared) {
      separator = compared;
      loose = kind.password || kind.wide || text.startsWith('--', begin) ? 2 : 6;
    }
    if (!separator && !quote) {
      separator = matchAt(PHRASE, text, at);
      loose = kind.password ? 6 : 8;
    }
    if (key.toLowerCase() === 'pass') {
      if (key !== 'PASS' || !/^\s*[:=]/.test(separator)) continue;
      loose = 6;
    }
    if (!separator) {
      loose = 0;
      if (kind.chinese && !quote) {
        separator = matchAt(/\s*[是为](?:[ \t]*(?=[（【《]?[!-~“‘「『])|[ \t]*\r?\n\s*(?=\S))/y, text, at);
        if (!separator) {
          separator = matchAt(/[ \t]+(?=[A-Za-z0-9])/y, text, at);
          loose = 8;
        }
      } else if (/--[\w-]*$/.test(text.slice(Math.max(begin, m.index - NAME_LOOK), m.index))) {
        // Below it only a list or a quote, all else on the next line went before.
        separator = (quote ? '' : matchAt(/[ \t]*\r?\n\s*(?=(?:[-*+•]|\d{1,2}[.)、])[ \t]|>)/y, text, at)) || matchAt(/[ \t]*[是为]\s*(?=[（【《]?[!-~“‘「『])/y, text, at) || matchAt(/[ \t]+(?!-)/y, text, at);
        tight = !quote && !separator.includes('\n');
        loose = quote || /[是为]/.test(separator) ? 8 : 0; // "`--api-key` sets the key"
      } else {
        separator = matchAt(/[ \t]+is[ \t]+|[ \t]*[是为](?:[ \t]*\r?\n)?\s*(?=[（【《]?[!-~“‘「『])/iy, text, at);
        loose = kind.password || /[是为]/.test(separator) ? 6 : 8;
      }
      if (!separator) {
        // `| password | Zq8kfake1 |`
        const cell = matchAt(CELL, text, at);
        if (cell && /\|[ \t]*$/.test(text.slice(Math.max(0, begin - 40), begin))) {
          const [, , value] = /\|[ \t]*(["'`]?)([^\s|"'`]+)/.exec(cell);
          const from = at + cell.indexOf(value, cell.indexOf('|'));
          if (looksSecret(value, kind.password ? 6 : 8) && !stays(text, from, kind)) cut(from, from + value.length);
        }
        continue;
      }
    }
    // `token is "of"`: a value in quotes has to look like one too.
    const strict = loose > 0 && !((kind.chinese || kind.password) && /^\s*[是为]\s*$/.test(separator));
    let colon = /[:：]/.test(separator) && !separator.includes('=');
    const arrow = separator.includes('=>');
    let start = at + separator.length;
    start += matchAt(ESCAPED_SPACE, text, start).length;
    let breaks = separator.split('\n').length - 1;
    if (breaks === 0) start += matchAt(EMPHASIS_AFTER, text, start).length; // on the next line `* ` opens an item
    /** Names whose value goes also when its marks do not fit together. */
    const strong = kind.password || kind.wide || (tight && text.startsWith('--', begin));
    // `密码：` and the value in the quote or the list below it.
    if (breaks > 0 && text[start] === '>') {
      const marks = matchAt(QUOTED_LINE, text, start);
      breaks += marks.split('\n').length - 1;
      start += marks.length;
    }
    // `token: Zq7f…`: the mark of a cut does not count, 4 characters of a random string are enough.
    const front = matchAt(BULLET, text, start) || matchAt(QUOTE, text, start);
    const short = matchAt(BEFORE_CUT, text, start + front.length);
    if (looksSecret(short, 4)) {
      cut(start + front.length, start + front.length + short.length);
      continue;
    }
    // `password: str = "x"`
    const typed = colon && !loose && breaks === 0 ? matchAt(TYPED, text, start) : '';
    if (typed) {
      start += typed.length;
      separator = ' = ';
      colon = false;
      if (!matchAt(QUOTE, text, start) && !/[[{]/.test(text[start] ?? '') && !hasRandom(matchAt(/[^\s,;]{1,200}/y, text, start))) continue;
    }
    if (breaks === 0 && matchAt(/(?:\[\s*\]|\{\s*\})(?=[\s,;)}\]"'\\]|$)/y, text, start)) continue; // `password = []`
    const listed = /[[{]/.test(text[start] ?? '') && (strong || kind.token || (arrow && kind.lone)) && !(quote.endsWith('"') && colon && text[start] === '[') ? randomIn(text, start, seenLists) : [];
    if (listed.length && !(kind.chinese && !quote && /["'`]/.test(text.slice(start, listed[0][0] - 1)))) {
      for (const [from, to] of listed) cut(from, to);
      continue;
    }
    // `password=>(x)`, no space around the arrow: the first word in the bracket. Calls and functions stay, and plain
    // words after `token`, `authToken` and Chinese names.
    if (!loose && separator === '=>' && (strong || kind.token || kind.lone)) {
      const bracket = matchAt(/[([{][ \t]*[“‘「『]?/y, text, start);
      const word = bracket && matchAt(/[^\s()[\]{}"'`“”‘’「」『』,;:=]{1,200}/y, text, start + bracket.length);
      const from = start + bracket.length;
      if (HAS_TEXT.test(word) && !text.startsWith(MARK, from - 1) && !matchAt(IN_CODE, text, from + word.length) && !/^(?:async|await|const|function|if|let|new|return|this|throw|typeof|var|void)$/.test(word)
        && ((strong && !kind.chinese && !kind.code) || hasRandom(word) || /^\d{8,}$/.test(word))) {
        cut(from, from + word.length);
        continue;
      }
    }
    if (arrow && (strong || kind.token || kind.lone)) {
      const word = matchAt(/[^\s"'`,;()[\]{}“”‘’「」『』]{8,200}/y, text, start);
      if ((hasRandom(word) || ((strong || kind.lone) && /^\d{8,}$/.test(word))) && !/^(?:[(.[]|[ \t]*=>)/.test(text.slice(start + word.length, start + word.length + 9)) && !word.startsWith(MARK)) {
        cut(start, start + word.length);
        continue;
      }
    }
    if (!tight && !loose && !arrow) {
      const end = sentenceEnd(text, start, kind, { strong, breaks, stop: nextNamed(start + 1) });
      if (end > start) {
        cut(start, end);
        continue;
      }
    }
    const bullet = breaks > 0 ? matchAt(BULLET, text, start) : '';
    start += bullet.length;
    // JSON writes a line break as two characters, which used to count as part of the value.
    const equals = stringDepth > 0 && /^\s*[=＝]\s*$/.test(separator);
    let joined = equals && breaks > 0;
    const boxed = MARKED.test(text[start - bullet.length] ?? '') ? valueInMarks(text, start - bullet.length, kind, { strong: strong || joined, strict, breaks, separator }) : undefined;
    if (boxed) {
      cut(boxed.from, boxed.to);
      continue;
    }
    if (breaks === 0 && /[是为]/.test(separator) && /[（【《]/.test(text[start] ?? '')) continue; // `密码是（必填）`
    const fenced = valueInFence(text, start, (strong && !strict) || equals);
    if (fenced !== undefined && (strong || kind.lone)) openBlock(start);
    // `""x""` in a block
    const inBlock = fenced === undefined ? 0 : start + matchAt(FENCE, text, start).length + matchAt(/\s{0,80}/y, text, start + matchAt(FENCE, text, start).length).length;
    const doubled = inBlock && matchAt(/(\\?["'`])\1(?!\1)/y, text, inBlock) ? valueInMarks(text, inBlock, kind, { strong, strict, breaks: 1, separator }) : undefined;
    if (doubled) {
      cut(doubled.from, doubled.to);
      continue;
    }
    // A quote never closed: 8 digits after `token` go there as well.
    const digits = inBlock && kind.lone && !strict ? matchAt(/(?:\\?["'`]|[“‘「『])\d{8,}(?=\s|$)/y, text, inBlock) : '';
    if (digits) {
      cut(inBlock + digits.search(/\d/), inBlock + digits.length);
      continue;
    }
    if (fenced < 0) continue;
    if (fenced > 0) {
      start = fenced;
      breaks = 1;
      joined = equals;
    } else if (bullet && !isItem(text, start, strong && !strict)) continue;

    // `password=("x")`
    if (strong && text[start] === '(' && matchAt(/\((["'`])[^"'`\r\n]{1,200}\1\)/y, text, start)) start += 1;

    const open = matchAt(QUOTE, text, start);
    // `password=\\"a x`: closed on a line below, or never.
    if (open.length === 2 && strong && !strict && !arrow && breaks === 0 && /[=:：＝]/.test(separator) && HAS_TEXT.test(text[start + 2] ?? '') && !inQuotes(start, open) && !matchAt(/[^\r\n]{0,4000}/y, text, start + 2).includes(open)) {
      const end = escapedQuoteEnd(text, start + 2, open);
      if (end > start + 2 && !callAt(text, start + 2, kind, false)) {
        cut(start + 2, end);
        continue;
      }
    }
    if (open) {
      const mark = open.at(-1);
      const depth = open.length - 1;
      const curly = CLOSERS[mark] !== mark;
      const inside = depth < 8 && mark in OPENERS && inQuotes(start, open);
      const from = start + open.length;
      if (inside && (from >= text.length || matchAt(LABEL_NEXT, text, from))) continue;
      const opens = !inside || LETTER_OR_DIGIT.test(text[from]);
      // Below a blank line a text of several lines may be prose: after an English key when it starts with
      // a function word (`"See the guide …"`) and all of its words are plain, after `token` and `credentials` unless a
      // word looks like a secret. Never in curly quotes.
      const far = breaks > 1 && !kind.chinese && !curly && (strong ? startsSentence(text, from) && isPlainProse(text, from, CLOSERS[mark], depth) : !hasSecretWord(text, from, CLOSERS[mark], depth)) && !isMixed(matchAt(/\S{1,200}/y, text, from), 6) && !(mark === "'" && !strong && matchAt(/"?(?:[^\s'"]{1,40} ){0,8}[A-Za-z]+'[A-Za-z]/y, text, from) && !startsSentence(text, from));
      const end = closingQuote(text, from, CLOSERS[mark], depth, depth === 0 && opens && !far);
      // `密码: ""x`, `密码: "{"x":9}"`: a quote right after the first one, or after marks only.
      if (end >= from && depth === 0 && (kind.password || curly) && !strict && !arrow && !inside && !(quote && kind.chinese && end > from) && (end === from || kind.chinese) && !HAS_TEXT.test(text.slice(from, Math.min(end, from + 9))) && end - from < 9
        && (LETTER_OR_DIGIT.test(text[end + 1] ?? '') || (end === from && /["'`$%#@!<([{「『“‘]/.test(text[end + 1] ?? '')))) {
        const run = beforeNextKey(text, start, runEnd(text, start, nextNamed(start + 1)));
        if (run > end + 1 && (strong || tight || isMixed(text.slice(end + 1, Math.min(run, end + VALUE_LOOK)), 5)) && HAS_TEXT.test(text.slice(end + 1, Math.min(run, end + VALUE_LOOK)))) {
          cut(start, run);
          continue;
        }
      }
      if (end === from) continue; // empty
      if (end > from) {
        const value = text.slice(from, Math.min(end, from + NAME_LOOK));
        if ((strict && !isMixed(value, 6) && !(/[是为]/.test(separator) && value.includes('\n'))) || isCount(kind, value, true) || isDirectory(kind, text.slice(from, Math.min(end, from + QUOTE_LOOK + 1)), true) || (mark === '`' && staysInBackticks(text, from, value, kind))) {
          KEY.lastIndex = end;
          continue;
        }
        // `"aaa"bbb`: one word in a shell.
        let rest = depth === 0 ? matchAt(/_*[A-Za-z0-9$@#%^+=][\w$@#%^+=]*/y, text, end + 1) : '';
        if (/^["'*]{0,2}[ \t]*[:：＝]/.test(text.slice(end + 1 + rest.length, end + 21 + rest.length)) && !isMixed(rest, 8)) rest = '';
        if (KEY_THEN_EQUALS.test(rest) || (KEY_AT_END.test(rest) && /^["'`]?[ \t]*[=:：＝]/.test(text.slice(end + 1 + rest.length, end + 21 + rest.length)))) rest = '';
        if (value === MARK && !rest) {
          KEY.lastIndex = end;
          continue;
        }
        // `"aaa"bbb"ccc"`
        if (rest && (strong || tight)) rest += matchAt(/(?:["'`][\w$@#%^+=]{1,200})+["'`]?(?![\w:：=])/y, text, end + 1 + rest.length);
        if (rest) {
          out += `${text.slice(done, from)}${MARK}${text[end]}`;
          done = end + 1 + rest.length;
          KEY.lastIndex = done;
        } else cut(from, end);
        continue;
      }
      // Never closed. Cut off at the end of the text: all of it goes. Else the first word goes, the
      // text after it stays.
      if ((breaks < 2 ? opens : !inside && HAS_TEXT.test(text.slice(from, from + VALUE_LOOK))) && (!strict || isMixed(text.slice(from, from + VALUE_LOOK), 6)) && isCutOff(text, from, CLOSERS[mark], stops)) {
        out += `${text.slice(done, from)}${MARK}${open.slice(0, -1)}${CLOSERS[mark]}`;
        done = text.length;
        break;
      }
      // In a string of JSON the quote has the rest of its line.
      if (stringDepth > 0 && breaks === 0 && opens && !strict && !arrow && (strong || tight || curly) && !text.startsWith(MARK, from)) {
        const whole = matchAt(/[^\r\n]{0,1000}/y, text, from);
        const field = /[,;][ \t]*\\*["'`]/.exec(whole)?.index ?? whole.length;
        // Up to the next name, or over it to the next quote of the kind.
        const stop = Math.min(from + field, Math.max(from + 1, nextNamed(from + 1)));
        const later = curly ? -1 : text.indexOf(mark, from);
        const paired = later > stop && later < from + whole.length ? beforeNextKey(text, from, nextQuote(text, from, later, mark)) : -1;
        const line = Math.max(paired, beforeNextKey(text, from, from + text.slice(from, stop).replace(/[\s,;|]+$/, '').length));
        if (/[\r\n]/.test(text[from + whole.length] ?? '') && HAS_TEXT.test(text.slice(from, line)) && /\s/.test(text.slice(from, line)) && !callAt(text, from, kind, false)) {
          cut(start, line);
          continue;
        }
      }
      const below = !far || closingQuote(text, from, CLOSERS[mark], depth, true) < 0;
      const ends = !curly || (!strict && !arrow && hasQuoteAhead(text, from, stops));
      let field = ends && depth === 0 && !strict && !arrow && (breaks < 2 ? opens : below && !inside) ? beforeField(text, from, curly ? '"' : mark) : -1;
      // `"password=“x y", …`: up to the end of the text it is in.
      if (field < 0 && curly && ends) {
        field = outerQuote(text, from);
        // `password=“x y "c" d`: up to the quote. `“x["c"]` and `“x“y”z”` are read as one word below.
        if (field < 0 && stops.line < from + QUOTE_LOOK && /^[^”」』]*[ \t][^”」』]*$/.test(text.slice(from, stops.line)) && !callAt(text, from, kind, false)) {
          field = nextQuote(text, from, stops.line, '"');
          if (field > from) field = beforeNextKey(text, from, field);
        }
      }
      // `password="x y "c" d`: up to the next quote of the kind on the line, or the next name.
      if (field < 0 && !curly && depth === 0 && !strict && !arrow && (breaks < 2 ? opens : below && !inside)) {
        isCutOff(text, from, mark, stops);
        field = text[stops[mark]] === mark ? nextQuote(text, from, stops[mark], mark) : -1;
        if (field > from) field = beforeNextKey(text, from, field);
      }
      // `\"x y "c" d\"`: the same one layer down, but not over an escaped line break.
      if (field < 0 && !curly && depth > 0 && breaks < 2 && opens && !strict && !arrow) {
        isCutOff(text, from, mark, stops);
        field = stops[mark];
        if (text[field] !== mark || field > from + QUOTE_LOOK || /\\[nr]/.test(text.slice(from, field))) field = -1;
        else {
          while (field > from && /[ \t\\]/.test(text[field - 1])) field -= 1;
          field = /[ \t]/.test(text.slice(from, field)) ? beforeNextKey(text, from, field) : -1;
        }
      }
      if (field > from && HAS_TEXT.test(text.slice(from, field)) && !text.startsWith(MARK, from)) {
        cut(start, field);
        continue;
      }
      let valueEnd = endOf(from, kind.wide || depth === 0, kind.chinese);
      // `password:“x，y`: the quote was opened, so the text after the mark is in it.
      if (curly && (strong || tight) && !arrow && !strict && valueEnd > from && CHINESE_END.test(text[valueEnd] ?? '')) valueEnd = beforeNextKey(text, from, valueEnd + matchAt(/[^\s,;"'`|<>)}\]]*/y, text, valueEnd).length);
      const call = callAt(text, from, kind, false);
      if (call && !keepsCall(call, kind, true)) valueEnd = Math.max(valueEnd, call.end);
      // `「「x」」`, `''x'`, `“x\”`: marks around marks.
      const run = strict || arrow || inside || !(strong || tight || curly || (depth === 0 && valueEnd === from)) ? from : runEnd(text, from, nextNamed(from + 1));
      if (run > from && curly && (strong || tight) && !HAS_TEXT.test(text.slice(from, Math.min(valueEnd, from + VALUE_LOOK)))) valueEnd = from; // `“{"x":9}`
      if (run > from && run >= valueEnd && (strong || tight || isMixed(text.slice(from, Math.min(run, from + VALUE_LOOK)), 6)) && (valueEnd === from || (strong && /["'`]/.test(text[run] ?? '') && text[run - 1] === '\\') || ((strong || !/["'`]/.test(mark)) && /["'`”’」』][)}\]]*(?:[,;]\S*)?$/.test(text.slice(valueEnd, run)))) && HAS_TEXT.test(text.slice(from, Math.min(run, from + VALUE_LOOK)))) {
        valueEnd = beforeNextKey(text, from, run);
        if (valueEnd > from) {
          cut(start, valueEnd);
          continue;
        }
      }
      const word = text.slice(from, Math.min(valueEnd, from + VALUE_LOOK));
      const more = /^[ \t]*\S/.test(text.slice(valueEnd, valueEnd + NAME_LOOK));
      if (word && !word.startsWith(MARK) && (isMixed(word, 6) || (!strict && /^\d{8,}$/.test(word)) || (breaks > 0 && below && strong && !strict && HAS_TEXT.test(word) && (kind.chinese || /^[ \t]*(?:$|[\r\n])/.test(text.slice(valueEnd, valueEnd + NAME_LOOK)))) || (breaks === 0 && depth === 0 && (strong || !(kind.loose || kind.code)) && !arrow && !strict && /[:=：＝]/.test(separator) && HAS_TEXT.test(word) && closingQuote(text, from, CLOSERS[mark], depth, true) < 0) || (breaks === 0 && !arrow && !strict && (kind.chinese || (more && depth === 0 && HAS_TEXT.test(word)))) || (breaks > 0 && below && more && depth === 0 && !arrow && !strict && HAS_TEXT.test(word)) || (curly && below && !arrow && !strict && HAS_TEXT.test(word) && (strong || /^\s*[=＝]\s*$/.test(separator))))) cut(start, widen(from, valueEnd, kind, tight));
      continue;
    }

    if (quote.endsWith('"') && colon && matchAt(/\{\s*\}/y, text, start)) continue;
    if (quote.endsWith('"') && colon && /[[\d-]/.test(text[start] ?? '')) {
      const found = redactNumbers(text, start, quote, kind);
      if (found) {
        if (found.value !== text.slice(start, found.end)) {
          out += text.slice(done, start) + found.value;
          done = found.end;
        }
        KEY.lastIndex = Math.max(found.end, KEY.lastIndex);
        continue;
      }
    }
    const scheme = matchAt(/bearer[ \t]+(?=\S)/iy, text, start);
    start += scheme.length;
    const first = text[start];
    if (first === undefined || (arrow && !(strong && separator === '=>' && !/[({[]/.test(first)))) continue;
    if (/[=>]/.test(first) && !(strong && /[A-Za-z\d\u3400-\u9fff]/.test(text[start + 1] ?? ''))) continue;
    if (text.startsWith(MARK, start) && !/[\w,;]/.test(text[start + MARK.length] ?? '')) continue;
    if (first === ':' && !kind.wide && !tight) continue;
    let end = Math.max(endOf(start, kind.wide && !quote, kind.chinese), start + nameOnly(text, start, kind, tight).length);
    // `密码: 》x`
    const after = text[Math.max(start, end)] ?? '';
    if (CHINESE_END.test(after) && !((strong || tight) && end > start && /[“‘「『]/.test(after)) && !HAS_TEXT.test(text.slice(start, Math.min(end, start + 9)))) end = Math.max(end, widen(start, Math.max(start, end), kind, tight));
    if (end <= start) continue;
    const call = callAt(text, start, kind, /^[ \t]+[=:][ \t]+$/.test(separator));
    if (call && !keepsCall(call, kind, tight)) end = Math.max(end, call.end);
    const bracket = text[start] === '(' ? 1 : 0;
    const index = matchAt(INDEXED, text, start + bracket);
    if (index) end = Math.max(end, start + bracket + index.length + (text[start + bracket + index.length] === ')' ? bracket : 0));
    if (/[(（]/.test(first) && isGroup(text, start, kind, {}) && bracketsGo(text, start, kind, tight || /^[=＝]$/.test(separator))) end = Math.max(end, closingBracketOf(text, start) + 1);
    // `summer["x9"]`
    if (/[[(]/.test(text[end - 1])) end += matchAt(/(["'`])[^"'`\r\n]{0,200}\1[\])]+/y, text, end).length;
    if (strong || tight) {
      // `**「x」**`: only marks up to here.
      if (/["'`“‘「『]/.test(text[end] ?? '') && !HAS_TEXT.test(text.slice(start, Math.min(end, start + 9))) && !isObject(text, start, kind, quote !== '')) {
        const run = runEnd(text, start, nextNamed(start + 1));
        if (HAS_TEXT.test(text.slice(end, Math.min(run, end + VALUE_LOOK)))) end = beforeNextKey(text, start, run);
      }
    }
    const value = text.slice(start, Math.min(end, start + VALUE_LOOK));
    if (/^(?:[|>][-+\d]*|[-*•])$/.test(value)) continue;
    if (value === MARK || (/^[-?+=]\}/.test(value) && text.startsWith('${', begin - 2))) continue; // `${TOKEN:-}`
    // `Basic [REDACTED]`: done by the rule for it.
    if (/^(?:basic|token)$/i.test(value) && /^[ \t]+\[REDACTED/.test(text.slice(end, end + 20))) continue;
    // `"token": 芝麻：x9`: more than Chinese.
    const goesOn = quote !== '' && !quote.endsWith('`') && CHINESE_END.test(after) && /[A-Za-z\d]/.test(text[end + 1] ?? '');
    if ((!goesOn && isChineseNote(kind, value, text.slice(Math.max(0, m.index - 12), m.index), fenced > 0 ? `${separator}\n` : separator, quote)) || isCount(kind, value, quote !== '' || (/^[=＝]/.test(separator) && !kind.token)) || isDirectory(kind, text.slice(start, Math.min(end, start + QUOTE_LOOK + 1)).replace(/[)\]}>.:]+$/, ''), false) || stays(text, start, kind, { colon, tight: tight || /^[=＝]$/.test(separator), spaced: /^[ \t]+[=:][ \t]+$/.test(separator), quoted: quote !== '' })) continue;
    // `idToken: IdToken`, `userToken: token`
    if (colon && (!kind.wide || kind.code) && !kind.chinese && /^[A-Za-z]+$/.test(value) && PROPERTY_LEAF.test(value)) continue;
    // "`apiKey`: prefer the other one"
    if (quote.endsWith('`') && colon && /^[A-Za-z]+$/.test(value) && /^[ \t]+[A-Za-z`]/.test(text.slice(end, end + 20))) continue;
    if (bullet && CHINESE_ONLY.test(value) && isNoteText(value, '忘记')) continue; // steps: `1. 打开设置`
    if (loose) {
      if (kind.token && /^[A-Za-z_$]+\$\d+$/.test(value)) continue; // `ArrowToken$1`
      if (!(/^\s*is\s|^\s+$/i.test(separator) ? looksSecret : isMixed)(value, loose)) continue;
    } else if (breaks > 0) {
      // On the next line: a word alone on it, or one that looks like a secret; not the next key.
      const lineEnd = text.indexOf('\n', end);
      const rest = text.slice(end, lineEnd < 0 ? text.length : Math.min(lineEnd, end + NAME_LOOK));
      const name = value.replace(/[:：]$/, '');
      const isKey = !/^\d*$/.test(name) && name !== value || /^[ \t]*[:：=＝]/.test(rest);
      if (kind.chinese && kind.password && /^[ -~]*：$/.test(text.slice(start, end + 1)) && LETTER_OR_DIGIT.test(text[end + 1] ?? '')) {
        cut(start, endOf(end + 1, false, true));
        continue;
      }
      if (isKey && /^[\w.\u3400-\u9fff*-]+$/.test(name) && (name.includes('_') || !isMixed(name, 8))) continue;
      // `口令 =`, `密码是` with nothing after it: only a word alone on its line. In JSON the first word.
      if (stringDepth === 0 && kind.chinese && !colon && !joined && !isMixed(value, 6) && HAN.test(value) && (!/^[\s,.;:!?)}\]"'`|，。；：、！？）】」]*$/.test(rest))) continue;
      if (!isMixed(value, 6) && (!(kind.wide || kind.password || (/^[=＝]\s*$/.test(separator) && ((joined && !value.includes(MARK)) || !kind.token || HAN.test(value))) || (!kind.token && /^\d{6,}$/.test(value)) || (kind.lone && /^\d{8,}$/.test(value))) || !/[\p{L}\p{N}]/u.test(value) || HTML_TAG.test(value) || /^\d{1,3}[.)、]$/.test(value) || matchAt(INSTRUCTION, text, start))) continue;
    } else if (!tight && kind.weak && !(!kind.token && /^\d{6,}$/.test(value)) && !(kind.lone && /^\d{8,}$/.test(value)) && !isMixed(value, 8) && !isMixed(text.slice(start, Math.min(widen(start, end, kind), start + VALUE_LOOK)), CHINESE_END.test(value) ? 7 : 8)) continue;
    const last = widen(start, end, kind, tight);
    // `password:sunshine Zq7fakeA9`
    const second = strong ? matchAt(/(?:[ \t]+[!#-&*+\-./\d?-Z\\^_a-z~]{1,40})?[ \t]+[^\s"'`,;|，。；：:=＝(){}[\]<>]{8,200}(?=$|[\s"'`,;|，。；)}\]])/y, text, last) : '';
    if (second && hasRandom(second) && last + second.length <= nextNamed(last) && !/^\s*(?:[-/]|\[)/.test(second)) {
      cut(start, last + second.length);
      continue;
    }
    // `api_key: x9,"Zq7fakeA9 | y`: the quote opens no field.
    const quoted = strong ? matchAt(/,[ \t]*"[^\s"'`,:：|]{8,200}(?=[\s|]|$)/y, text, last) : '';
    if (quoted && hasRandom(quoted.replace(/^[^"]*"/, '')) && !quoted.includes(MARK)) {
      cut(start, last + quoted.length);
      continue;
    }
    cut(start, joined && kind.chinese && HAN.test(value) ? Math.max(last, beforeNextKey(text, start, last + matchAt(PLAIN_WORDS, text, last).length)) : last);
  }
  hideInBlock(text.length);
  return done ? out + text.slice(done) : text;
}

// ---- strings in JSON ----

const LAYERS = 4;
const ABOUT_SECRETS = new RegExp(`${LATIN_KEY}|pass|key|cookie|authorization|bearer|${CHINESE_KEY}`, 'i');
const KEY_NAME = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY})$`, 'i');
const ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\', '/': '/' };
/** `"C:\new\token=x"`: a path with a name in it, not a line break and a tab. */
const WRITTEN_PATH = /(?<![A-Za-z\\])[A-Za-z]:\\[A-Za-z]|(?<!\\)(?:\\\\)*\\token/i;

/** A name at the end of a line whose value is still to come, or is in a quote that is still open. */
const OPEN_AT_END = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY})(?:\\\\*["'\x60*]){0,2}[ \\t]*(?:(?::=|=>|={1,3}|[:：＝是为]|is\\b)[ \\t]*([|>][-+\\d]*[ \\t]*|\\\\*(["'\x60])(?:(?!\\2)[^\\r\\n])*|[“‘「『][^”’」』\\r\\n]*)?)?$`, 'i');

/** The last name of a line when nothing follows its separator: `"a password is \"x\" secret:`, or `--password`, which needs none. Also with the `|` or the fence after it. */
const LAST_AT_END = new RegExp(`(?:(?:${LATIN_KEY}|${CHINESE_KEY})(?:\\\\*["'\x60*]){0,2}[ \\t]*(?::=|=>|={1,3}|[:：＝是为]|is\\b)(?:[ \\t]*(?:[|>][-+\\d]*|\x60{3,20}[\\w+-]{0,20}|~{3,20}[\\w+-]{0,20}))?|(?<=--[\\w-]{0,40})(?:${LATIN_KEY}))[ \\t]*$`, 'i');

/** How much of the source of a string is well written: a cut can go through an escape. */
function wellWritten(source) {
  let i = source.indexOf('\\');
  while (i >= 0) {
    const long = source[i + 1] === 'u' && /^[\da-f]{4}$/i.test(source.slice(i + 2, i + 6));
    if (!long && !(source[i + 1] in ESCAPES)) return i;
    i = source.indexOf('\\', i + (long ? 6 : 2));
  }
  return source.length;
}

/** The text of a string, else undefined. `spans` gets `index in the text, index in the source` after each escape. */
function decodeString(source, spans) {
  let out = '';
  let from = 0;
  for (let i = source.indexOf('\\'); i >= 0; i = source.indexOf('\\', from)) {
    const kind = source[i + 1];
    const long = kind === 'u' && /^[\da-f]{4}$/i.test(source.slice(i + 2, i + 6));
    const ch = long ? String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16)) : ESCAPES[kind];
    if (ch === undefined) return undefined;
    out += source.slice(from, i) + ch;
    from = i + (long ? 6 : 2);
    spans?.push([out.length, from]);
  }
  return out + source.slice(from);
}

/** `after` as the source of a string. What was not redacted keeps the way it was written: `\/`, `\u4e2d`. */
function encodeString(source, before, after) {
  const spans = [];
  decodeString(source, spans);
  let n = 0;
  // Positions only grow. Right after an escape the text goes on as it is.
  const sourceIndex = (index) => {
    while (n < spans.length && spans[n][0] <= index) n += 1;
    const [at, written] = n ? spans[n - 1] : [0, 0];
    return written + index - at;
  };
  const pieces = after.split(MARK);
  let at = 0;
  return pieces.map((piece, i) => {
    if (piece === '') return '';
    let found = at < 0 ? -1 : before.indexOf(piece, at);
    if (i === pieces.length - 1 && found >= 0 && before.endsWith(piece)) found = before.length - piece.length;
    if (found < 0) {
      at = -1;
      return JSON.stringify(piece).slice(1, -1);
    }
    at = found + piece.length;
    const first = sourceIndex(found);
    return source.slice(first, sourceIndex(at));
  }).join(MARK);
}

/** The `'` or the backtick that opens the value of a name before `at` on its line and is not closed there. */
function openValue(text, at) {
  return IN_VALUE.exec(text.slice(Math.max(0, at - NAME_LOOK), at))?.[1];
}
const IN_VALUE = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY})(?:\\\\*["'\x60*]){0,2}[ \\t]*[:=：＝][ \\t]*(['\x60])(?:(?!\\1)[^\\r\\n])*$`, 'i');

/** The `\"` that opens the value of a name before `at` on its line and is not closed there, marks before it or not. */
function escapedValue(text, at) {
  return IN_ESCAPED.exec(text.slice(Math.max(0, at - NAME_LOOK), at))?.[1];
}
const IN_ESCAPED = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY}|_KEY)(?:\\\\*["'\x60*]){0,2}[ \\t]*[:=：＝][ \\t]*(?:[*_~]{1,3}|[([{<（【][ \\t]*|<[a-z][a-z1-6]*>)?(\\\\+["'])(?:(?!\\1)[^\\r\\n])*$`, 'i');

/**
 * The strings of `text` that are to be read on their own: `{ from, to, value }` without the quotes.
 * Every one with an escape in it; without one only those that speak of secrets, the rules see the
 * same letters in the text itself. A string opens after a bracket, a comma, a colon, `=`, `>` or a space and closes before a
 * mark or a space; without a closing quote (JSON that was cut) it runs to the end of the line. One
 * without escapes counts only between the marks of JSON.
 */
function stringsOf(text) {
  const found = [];
  let next = 0;
  // JSON that was cut at the front: `… password:\n x", "next": 1}`.
  const front = matchAt(/(?:[^"\\\r\n]|\\[^\r\n]){1,100000}(?="[ \t]*(?:[,}\]]|$))/y, text, 0);
  // With nothing after the quote it may as well be a text that ends in one: `password=a\nb, x"`. Then only
  // letters written as `\u5bc6` speak for JSON.
  const alone = !HAS_TEXT.test(text.slice(front.length, front.length + NAME_LOOK)) && !/["}\],]/.test(text.slice(front.length + 1, front.length + NAME_LOOK));
  // `password: 'a\n", token: b'`: the quote is part of the value, the other one closes before the next `"`.
  const around = front.includes('\\') && openValue(text, front.length);
  const outside = front.includes('\\') && escapedValue(text, front.length);
  const inValue = (around && matchAt(/[^"\r\n]{1,1000}/y, text, front.length + 1).includes(around))
    || (outside && matchAt(/[^\r\n]{1,1000}/y, text, front.length + 1).includes(outside));
  if (front.includes('\\') && !inValue && !WRITTEN_PATH.test(front) && !(alone && !/\\u[\da-f]{4}/i.test(front))) {
    const value = decodeString(front);
    if (value !== undefined) {
      found.push({ from: 0, to: front.length, value });
      next = front.length + 1;
    }
  }
  for (let i = text.indexOf('"', next); i >= 0; i = text.indexOf('"', next)) {
    let b = i - 1;
    while (b >= next && /\s/.test(text[b])) b -= 1;
    const mark = b < 0 ? '' : text[b];
    let escaped = false;
    let end = i + 1;
    for (; end < text.length; end += 1) {
      const ch = text[end];
      if (ch === '"' || ch === '\n' || ch === '\r') break;
      if (ch === '\\') {
        escaped = true;
        if (text[end + 1] !== '\n' && text[end + 1] !== '\r') end += 1;
      }
    }
    end = Math.min(end, text.length);
    const closed = text[end] === '"';
    next = closed ? end : end + 1;
    if (mark !== '' && !'{[,:'.includes(mark) && !(escaped && (b < i - 1 || '(=>'.includes(mark)))) continue;
    let a = end + 1;
    if (closed) while (a < text.length && /[ \t\r\n]/.test(text[a])) a += 1;
    const follows = text[a] ?? '';
    if (closed ? follows !== '' && !',:}]'.includes(follows) && !(escaped && (a > end + 1 || ');\'`<|&…'.includes(follows))) : !escaped) continue;
    let source = text.slice(i + 1, end);
    if (closed) next = end + 1;
    if (!escaped) {
      // A name (`"api key":`) and a plain word stay where the rules can see them.
      if ((follows !== ':' || (/[:=：＝]/.test(source) && !KEY_NAME.test(source))) && ABOUT_SECRETS.test(source) && /[^\w\s.\u3400-\u9fff-]/.test(source)) found.push({ from: i + 1, to: end, value: source });
      continue;
    }
    if (!closed) {
      // `password: 'a; token="b'\n`: the quote is part of the value in the other quotes.
      const around = openValue(text, i);
      if (around && source.includes(around)) continue;
      // `DB_PASSWORD=(\"a","b\")`: part of the value in the escaped quotes.
      const outside = escapedValue(text, i);
      if (outside && source.includes(outside)) continue;
      source = source.slice(0, wellWritten(source));
      // `"… password:` with the value on the next line: the name stays with it.
      const tail = end < text.length ? source.slice(-QUOTE_LOOK) : '';
      const last = LAST_AT_END.exec(tail) ?? OPEN_AT_END.exec(tail);
      // Not when it starts here, after an escape: JSON has no line breaks, the rest was cut.
      if (last && !(last[1]?.includes('\\') && HAS_TEXT.test(last[1].replace(/\\+[nrt]/g, '')))) {
        let name = nameStart(source, Math.max(0, source.length - QUOTE_LOOK) + last.index);
        // `\"the password\":`: the quote that opens the name stays with it as well.
        if (/[^\s:=：＝]\\*["'`][ \t]*[:=：＝][^"'`]*$/.test(last[0].slice(0, NAME_LOOK))) {
          let open = name;
          while (open > 0 && name - open < NAME_LOOK && !/["'`“”‘’「」『』\\\r\n]/.test(source[open - 1])) open -= 1;
          if (/["'`]/.test(source[open - 1] ?? '')) name = open;
        }
        source = source.slice(0, name && /["'`]/.test(source[name - 1]) ? beforeMark(source, name) : name).replace(/[\s,;，；。、！？{}(<|]{1,20}$/, '');
      }
      source = source.slice(0, wellWritten(source));
    }
    if (WRITTEN_PATH.test(source)) continue;
    const value = decodeString(source);
    if (value === undefined) continue;
    // `"\"password\":"<x>"`: the value is behind the quote.
    if (closed && follows !== '' && !',:}]'.includes(follows) && /["'][ \t]*[:=：＝][ \t]*$/.test(value) && OPEN_AT_END.test(value.slice(-VALUE_LOOK))) continue;
    // `"a\" password": "x"`: the name is what follows the last mark in it.
    const label = follows === ':' || follows === '=' ? /[^"'`\\\r\n]{0,79}$/.exec(value.slice(-80))[0] : '';
    const name = label !== '' && KEY_NAME.test(label) && (label.length === value.length || value.length > 80 || /["'`\\\r\n]/.test(value));
    found.push({ from: i + 1, to: i + 1 + source.length, value: name && label.length < value.length ? label.trimStart() : value, name });
  }
  return found;
}

const patterns = new Map();
/** The patterns for a string in the text around it, and for one that lost its end. */
function marksOf(marks) {
  if (!patterns.has(marks)) patterns.set(marks, [new RegExp(`([${marks.slice(0, 2)}]+)${marks[2]}`, 'g'), new RegExp(`[${marks}]+`, 'g')]);
  return patterns.get(marks);
}

/**
 * Runs `redact` over `text`, and over every string in it on its own, with its escapes undone: what
 * is redacted in a text is redacted in its JSON too, no value runs over the end of its string, and
 * JSON stays JSON. A string that does not change keeps every byte. In the text around them a letter
 * without a meaning stands for each string, so `"password": "…"` still goes by its name. Strings in
 * strings: up to 4 deep, the rest is read as it stands.
 */
/** How many strings of JSON the text that is read now is in. */
let stringDepth = 0;

export function redactInStrings(text, redact, layer = 0) {
  if (layer >= LAYERS || !text.includes('"')) return redact(text);
  const strings = stringsOf(text);
  if (strings.length === 0) return redact(text);
  // Three characters of the private use area that are not in the text.
  const marks = [];
  for (let code = 0xe000; code < 0xf8ff && marks.length < 3; code += 1) if (!text.includes(String.fromCharCode(code))) marks.push(String.fromCharCode(code));
  if (marks.length < 3) return redact(text);
  const [zero, one, stop] = marks;
  const kept = [];
  let outer = '';
  let done = 0;
  for (const { from, to, value, name } of strings) {
    const source = text.slice(from, to);
    const id = kept.length.toString(2).replace(/0/g, zero).replace(/1/g, one) + stop;
    if (name) {
      // `"\u5bc6\u7801": "x"`: the name in plain letters, what was written comes back after.
      outer += `${text.slice(done, from - 1)}${id}"${value}`;
      kept.push({ before: '', after: `"${value}`, source: `"${source}` });
    } else {
      stringDepth += 1;
      let after;
      try {
        after = redactInStrings(value, redact, layer + 1);
      } finally {
        stringDepth -= 1;
      }
      // What the rules ask of a value in quotes: a path for `pwd`, letters and digits after `is`.
      const hint = (isDirectoryPath(value) ? '/a/a' : isMixed(value.slice(0, NAME_LOOK), 6) ? 'x1x1x1' : HAS_TEXT.test(value) ? 'x' : '');
      outer += text.slice(done, from) + hint + id;
      kept.push({ before: hint, after: '', source: after === value ? source : encodeString(source, value, after) });
    }
    done = to;
  }
  outer = redact(outer + text.slice(done));
  let out = '';
  let at = 0;
  const [ids, left] = marksOf(marks.join(''));
  for (const m of outer.matchAll(ids)) {
    const string = kept[parseInt(Array.from(m[1], (ch) => (ch === zero ? '0' : '1')).join(''), 2)];
    const end = m.index + m[0].length;
    if (!string || !outer.endsWith(string.before, m.index) || !outer.startsWith(string.after, end)) continue;
    out += outer.slice(at, m.index - string.before.length) + string.source;
    at = end + string.after.length;
  }
  return (out + outer.slice(at)).replace(left, MARK);
}

// ---- right after an escape ----

const AFTER_ESCAPE = /\\(?:[nrtbf]|u[\da-fA-F]{4})(?=\w)/g;
/** `C:\\new\\`, `\\\\host\\`, `~\\`, `.\\`, `%TEMP%\\` in the word that ends here. */
const PATH_BEFORE = /(?:^|[^A-Za-z\\])(?:[A-Za-z]:|~|\.{1,2}|%\w+%|\$env:\w+)\\|(?:^|[^\w\\])\\\\\w/;

/** Whether `\t` in `D:\tsk-notes-2024` or `docs\tsk-notes.md` belongs to a path. */
function inPath(text, at, from) {
  const next = matchAt(/[\w-]{1,200}/y, text, from);
  // Only a name with a sign in it can look like a token by its first letters.
  if (!/^[A-Za-z]+[-_]/.test(next) || /(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z\d]{12}/.test(next)) return false;
  if (/^\.\w{1,5}(?!\w)/.test(text.slice(from + next.length, from + next.length + 8))) return true;
  const before = text.slice(Math.max(0, at - NAME_LOOK), at + 1);
  return PATH_BEFORE.test(before.slice(before.search(/[^\s"'`<>|]*$/)));
}

/**
 * Runs rules for the shapes of tokens (`sk-…`, `Bearer …`) where one follows `\n`, `\r` or `\t` as
 * it is written in a string: the letter of the escape hides where the token starts. For what
 * `redactInStrings` cannot undo: JSON that was cut, logs. Other text does not change.
 */
export function redactAfterEscapes(text, redact) {
  if (text.search(AFTER_ESCAPE) < 0) return text;
  let code = 0xf8ff;
  while (code > 0xe000 && text.includes(String.fromCharCode(code))) code -= 1;
  const mark = String.fromCharCode(code);
  const marked = text.replace(AFTER_ESCAPE, (escape, at) => (inPath(text, at, at + escape.length) ? escape : escape + mark));
  return redact(marked).replaceAll(mark, '');
}

// ---- YAML blocks ----

/**
 * `password: |` and the deeper-indented block below it (YAML block scalars), also in a Markdown
 * quote (`> password: |`). Before every other rule: later ones cannot tell a block from
 * `password: x` over indented prose. `=` goes with `|` only: `password =>` is an arrow.
 */
const YAML_BLOCK_HEAD = new RegExp(
  String.raw`((?:${LATIN_KEY}|${CHINESE_KEY})["']?[ \t]*(?:[:：]|=(?=[ \t]*\|))[ \t]*(?:\r?\n[ \t]+)?)`
  + String.raw`(?:[!&][^\s]*[ \t]+){0,2}[|>](?:[+-][1-9]?|[1-9][+-]?)?([ \t]+#[^\r\n]*)?[ \t]*(?=\r?\n)`,
  'gi',
);
const OPEN_VALUE = new RegExp(`(?:${LATIN_KEY}|${CHINESE_KEY})(?:\\\\*["'*]){0,2}[ \\t]*[:：=＝][ \\t]*(?:(["'])(?:(?!\\1)[^\\r\\n])*|“[^”\\r\\n]*|「[^」\\r\\n]*)$`, 'i');
const QUOTE_MARKS = /^(?:[ \t]{0,3}>[ \t]?)+/;

/** Columns `text` takes up at the start of a line; a tab runs to the next multiple of 8. */
function columnsOf(text) {
  let columns = 0;
  for (const ch of text) columns = ch === '\t' ? columns - (columns % 8) + 8 : columns + 1;
  return columns;
}

/** Index after `levels` Markdown quote marks at the start of the line at `at`, else -1. */
function afterQuoteMarks(text, at, levels) {
  let i = at;
  for (let n = 0; n < levels; n += 1) {
    while (text[i] === ' ' || text[i] === '\t') i += 1;
    if (text[i] !== '>') return -1;
    i += 1;
    if (text[i] === ' ') i += 1;
  }
  return i;
}

export function redactYamlBlocks(text) {
  // Nothing to do without a line break, written out or as `\n` in a string.
  return /\n|\\n/.test(text) ? redactInStrings(text, yamlBlocks) : text;
}

function yamlBlocks(text) {
  let out = '';
  let done = 0;
  let base = 0;
  YAML_BLOCK_HEAD.lastIndex = 0;
  for (let m = YAML_BLOCK_HEAD.exec(text); m; m = YAML_BLOCK_HEAD.exec(text)) {
    const headEnd = YAML_BLOCK_HEAD.lastIndex;
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    const line = text.slice(lineStart, m.index);
    const marks = QUOTE_MARKS.exec(line)?.[0] ?? '';
    // The block may leave the quote marks out.
    const levels = afterQuoteMarks(text, text.indexOf('\n', headEnd) + 1, marks.split('>').length - 1) < 0 ? 0 : marks.split('>').length - 1;
    const before = levels || !marks ? line.slice(marks.length) : '';
    if (/^[ \t]*\|/.test(before)) continue; // a table row
    // The block is deeper than its key, not than its line: in `- password: |` the key starts at
    // column 2. After other words on the line, the line's own indentation counts.
    // What is left of the last line of a block goes on the line of that block's key.
    if (!done || lineStart >= done) base = columnsOf((/^[ \t]*(?:-[ \t]+)*(?=["']?[\w.\u3400-\u9fff-]*$)/.exec(before) || /^[ \t]*/.exec(before))[0]);
    // End of the last line of the block; blank lines belong to it only with more of it after them.
    let end = headEnd;
    for (let at = text.indexOf('\n', headEnd) + 1; at > 0 && at < text.length;) {
      const next = text.indexOf('\n', at);
      const lineEnd = next < 0 ? text.length : next;
      const from = afterQuoteMarks(text, at, levels);
      if (from < 0) break;
      let i = from;
      while (text[i] === ' ' || text[i] === '\t') i += 1;
      if (i < lineEnd && text[i] !== '\r') {
        if (columnsOf(text.slice(from, i)) <= base) break;
        end = text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
      }
      at = next + 1;
    }
    if (end === headEnd) continue;
    // The last line may end in the name of the value on the next line.
    const last = text.slice(Math.max(headEnd, end - 80), end).trimEnd().length + Math.max(headEnd, end - 80);
    let cut = beforeNextKey(text, headEnd, last);
    if (cut === last) {
      // `… b token="x` and the closing quote further down.
      const line = Math.max(headEnd, end - 400, text.lastIndexOf('\n', last - 1) + 1);
      const open = OPEN_VALUE.exec(text.slice(line, last));
      if (open) cut = firstKeyIn(text, line, last);
    }
    if (cut < last) end = cut;
    out += `${text.slice(done, m.index)}${m[1]}${MARK}${m[2] ? ` ${m[2].trim()}` : ''}`;
    done = end;
    YAML_BLOCK_HEAD.lastIndex = end;
  }
  return done ? out + text.slice(done) : text;
}
