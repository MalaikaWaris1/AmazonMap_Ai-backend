const fs=require('node:fs');const path=require('node:path');const {RuleSetError}=require('./errors');const {HANDLERS}=require('./handlers');const {parsePath}=require('./paths');
function parseRuleSet(raw,source='rule set'){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new RuleSetError(`${source}: top level must be a JSON object`);
 if(typeof raw.version!=='string'||!raw.version.trim())throw new RuleSetError(`${source}: 'version' is required and must be a string`);
 if(!Array.isArray(raw.rules)||!raw.rules.length)throw new RuleSetError(`${source}: 'rules' must be a non-empty list`);
 const seen=new Set();const rules=raw.rules.map((entry,i)=>{
  if(!entry||typeof entry!=='object'||Array.isArray(entry))throw new RuleSetError(`${source}: rules[${i}] must be an object`);
  if(typeof entry.name!=='string'||!entry.name.trim())throw new RuleSetError(`${source}: rules[${i}] needs a name`);
  if(seen.has(entry.name))throw new RuleSetError(`${source}: duplicate rule name '${entry.name}'`);seen.add(entry.name);
  if(!HANDLERS.has(entry.type))throw new RuleSetError(`${source}: rule '${entry.name}' has unknown type '${entry.type}' (known: ${[...HANDLERS.keys()].sort().join(', ')})`);
  if(!Array.isArray(entry.fields)||!entry.fields.length)throw new RuleSetError(`${source}: rule '${entry.name}' needs a non-empty fields list`);
  for(const field of entry.fields){try{parsePath(field);}catch(e){throw new RuleSetError(`${source}: rule '${entry.name}': ${e.message}`);}}
  const enabled=entry.enabled??true;if(typeof enabled!=='boolean')throw new RuleSetError(`${source}: rule '${entry.name}': enabled must be true or false`);
  const params=entry.params??{};if(!params||typeof params!=='object'||Array.isArray(params))throw new RuleSetError(`${source}: rule '${entry.name}': params must be an object`);
  return {name:entry.name,type:entry.type,fields:[...entry.fields],params:HANDLERS.get(entry.type).validate(entry.name,params),enabled,description:String(entry.description??'')};
 });
 return {name:String(raw.name??'rule-set'),version:raw.version,rules,description:String(raw.description??'')};
}
function loadRuleSetFile(file){let raw;try{raw=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code==='ENOENT')throw new RuleSetError(`rule set file not found: ${file}`);if(e instanceof SyntaxError)throw new RuleSetError(`${path.basename(file)}: not valid JSON (${e.message})`);throw e;}return parseRuleSet(raw,path.basename(file));}
class RuleSetRegistry{
 constructor(directory=path.join(__dirname,'..','rulesets')){this.directory=directory;}
 activeVersion(){const file=path.join(this.directory,'manifest.json');let data;try{data=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code==='ENOENT')throw new RuleSetError(`no manifest.json in ${this.directory}`);if(e instanceof SyntaxError)throw new RuleSetError(`manifest.json: not valid JSON (${e.message})`);throw e;}if(!data||typeof data.active_version!=='string'||!data.active_version)throw new RuleSetError("manifest.json: 'active_version' is required");return data.active_version;}
 availableVersions(){if(!fs.existsSync(this.directory))return [];return fs.readdirSync(this.directory).filter(f=>/^ruleset_.*\.json$/.test(f)).map(f=>f.slice(8,-5)).sort((a,b)=>{const aa=a.match(/\d+/g)||[],bb=b.match(/\d+/g)||[];for(let i=0;i<Math.max(aa.length,bb.length);i++){const d=Number(aa[i]||0)-Number(bb[i]||0);if(d)return d;}return a.localeCompare(b);});}
 load(version=null){version=version||this.activeVersion();const rules=loadRuleSetFile(path.join(this.directory,`ruleset_${version}.json`));if(rules.version!==version)throw new RuleSetError(`ruleset_${version}.json declares version '${rules.version}'; file name and version inside must match`);return rules;}
}
module.exports={parseRuleSet,loadRuleSetFile,RuleSetRegistry};
