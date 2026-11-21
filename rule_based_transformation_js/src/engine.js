const path=require('node:path');const {HANDLERS}=require('./handlers');const {expand,parsePath,formatPath,getAt,setAt}=require('./paths');const {RuleSetRegistry}=require('./ruleset');
const DEFAULT_RULES_DIR=path.join(__dirname,'..','rulesets');
const clone=v=>v===undefined?undefined:JSON.parse(JSON.stringify(v));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
class RuleEngine{
 constructor(ruleSet){this.ruleSet=ruleSet;}
 static fromRegistry(directory=DEFAULT_RULES_DIR,version=null){return new RuleEngine(new RuleSetRegistry(directory).load(version));}
 transform(mapping){const data=clone(mapping);const changes=[],warnings=[];
  for(const rule of this.ruleSet.rules){if(!rule.enabled)continue;const handler=HANDLERS.get(rule.type);for(const field of rule.fields){for(const concrete of [...expand(data,parsePath(field))]){const label=formatPath(concrete);const original=clone(getAt(data,concrete));let outcome;try{outcome=handler.apply(original,rule.params);}catch(e){warnings.push({field:label,rule_name:rule.name,message:`rule failed: ${e.name}: ${e.message}`});continue;}
   if(outcome.warning)warnings.push({field:label,rule_name:rule.name,message:outcome.warning});if(!same(original,outcome.value)){setAt(data,concrete,outcome.value);changes.push({field:label,rule_name:rule.name,original_value:original,new_value:clone(outcome.value)});}
  }}}
  return new TransformResult(data,changes,warnings,this.ruleSet.name,this.ruleSet.version);
 }
 transformMany(mappings){return mappings.map(m=>this.transform(m));}
}
class TransformResult{
 constructor(data,changes=[],warnings=[],ruleSetName='',ruleSetVersion=''){this.data=data;this.changes=changes;this.warnings=warnings;this.rule_set_name=ruleSetName;this.rule_set_version=ruleSetVersion;}
 logDict(){return {rule_set:{name:this.rule_set_name,version:this.rule_set_version},changes:this.changes,warnings:this.warnings};}
 toDict(){return {data:this.data,...this.logDict()};}
}
function transformMapping(mapping,options={}){return RuleEngine.fromRegistry(options.rulesDir||DEFAULT_RULES_DIR,options.version||null).transform(mapping);}
module.exports={RuleEngine,TransformResult,DEFAULT_RULES_DIR,transformMapping};
