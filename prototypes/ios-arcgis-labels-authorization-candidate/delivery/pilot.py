"""Owner-operated CloudShell controller. No reserved/provisioned concurrency calls."""
import argparse, base64, hashlib, json, pathlib, re, time
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

p=argparse.ArgumentParser()
p.add_argument('action',choices=['deploy','url','arm','close','remove'])
p.add_argument('--account',required=True);p.add_argument('--revision',required=True)
p.add_argument('--device');p.add_argument('--challenge');p.add_argument('--expires-ms',type=int)
a=p.parse_args()
if not re.fullmatch(r'\d{12}',a.account) or not re.fullmatch(r'[0-9a-f]{40}',a.revision):p.error('Invalid identity')
def client(name):return boto3.client(name,region_name='us-east-1',config=Config(retries={'total_max_attempts':1},connect_timeout=3,read_timeout=15))
L=client('lambda');I=client('iam');G=client('logs')
name='gridly-labels-owner-test'; alias='owner'; role=name+'-execution'; group='/aws/lambda/'+name
arn='arn:aws:lambda:us-east-1:'+a.account+':function:'+name
tags={'GridlyPurpose':'build19-owner-labels','GridlySource':a.revision}
if client('sts').get_caller_identity()['Account']!=a.account:raise SystemExit('Wrong account')
def absent(fn,*args,**kwargs):
    try:return fn(*args,**kwargs)
    except ClientError as err:
        if err.response['Error']['Code'] not in ('ResourceNotFoundException','NoSuchEntity','NoSuchEntityException'):raise
def owned():
    actual=L.list_tags(Resource=arn)['Tags']
    if any(actual.get(k)!=v for k,v in tags.items()):raise SystemExit('Resource identity mismatch')
def wait():L.get_waiter('function_updated_v2').wait(FunctionName=name,WaiterConfig={'Delay':1,'MaxAttempts':45})
def close():
    owned()
    url=absent(L.get_function_url_config,FunctionName=name,Qualifier=alias)
    if url:
        try:L.update_function_url_config(FunctionName=name,Qualifier=alias,AuthType='AWS_IAM')
        except ClientError:
            # Removing the URL is the fallback. A new URL requires rebinding the phone.
            L.delete_function_url_config(FunctionName=name,Qualifier=alias)
    for sid in ('OwnerUrl','OwnerInvoke'):
        absent(L.remove_permission,FunctionName=name,Qualifier=alias,StatementId=sid)
    L.update_alias(FunctionName=name,Name=alias,FunctionVersion=disabled_version())
    latest=L.get_function_configuration(FunctionName=name)
    if latest.get('Environment',{}).get('Variables',{}).get('LABELS_ENABLED')!='false':
        L.update_function_configuration(FunctionName=name,RevisionId=latest['RevisionId'],Environment={'Variables':{'LABELS_ENABLED':'false'}})
        wait()
def disabled_version():
    versions=L.get_paginator('list_versions_by_function').paginate(FunctionName=name)
    for page in versions:
        for v in page['Versions']:
            if v['Version']!='$LATEST' and v.get('Description')=='closed '+a.revision:
                config=L.get_function_configuration(FunctionName=name,Qualifier=v['Version'])
                if config.get('Environment',{}).get('Variables',{}).get('LABELS_ENABLED')=='false':return v['Version']
    raise SystemExit('Closed version missing')
def deploy():
    m=json.loads(pathlib.Path('package-manifest.json').read_text());data=pathlib.Path('gridly-build19-private.zip').read_bytes()
    digest=hashlib.sha256(data)
    if m['revision']!=a.revision or digest.hexdigest()!=m['sha256'] or base64.b64encode(digest.digest()).decode()!=m['CodeSha256']:raise SystemExit('Artifact mismatch')
    if absent(L.get_function,FunctionName=name) or absent(I.get_role,RoleName=role) or any(x['logGroupName']==group for x in G.describe_log_groups(logGroupNamePrefix=group)['logGroups']):raise SystemExit('Resource exists; inspect before continuing')
    logarn='arn:aws:logs:us-east-1:'+a.account+':log-group:'+group+':log-stream:*'
    statements=[dict(Effect='Allow',Action='ssm:GetParameter',Resource='arn:aws:ssm:us-east-1:'+a.account+':parameter/gridly/pilot/satellite-labels/esri-oauth'),
                dict(Effect='Allow',Action=['logs:CreateLogStream','logs:PutLogEvents'],Resource=logarn)]
    principal=I.create_role(RoleName=role,Tags=[{'Key':k,'Value':v} for k,v in tags.items()],AssumeRolePolicyDocument=json.dumps({'Version':'2012-10-17','Statement':[dict(Effect='Allow',Principal={'Service':'lambda.amazonaws.com'},Action='sts:AssumeRole')]}))['Role']
    I.put_role_policy(RoleName=role,PolicyName='ExactPilot',PolicyDocument=json.dumps({'Version':'2012-10-17','Statement':statements}))
    G.create_log_group(logGroupName=group,tags=tags);G.put_retention_policy(logGroupName=group,retentionInDays=1)
    time.sleep(12)
    created=L.create_function(FunctionName=name,Role=principal['Arn'],Runtime='nodejs24.x',Handler='pilot.handler',Architectures=['x86_64'],Timeout=12,MemorySize=256,
                              Code={'ZipFile':data},Environment={'Variables':{'LABELS_ENABLED':'false'}},Tags=tags)
    if created['CodeSha256']!=m['CodeSha256']:raise SystemExit('Code hash mismatch')
    L.get_waiter('function_active_v2').wait(FunctionName=name)
    version=L.publish_version(FunctionName=name,CodeSha256=m['CodeSha256'],Description='closed '+a.revision)['Version']
    L.get_waiter('published_version_active').wait(FunctionName=name,Qualifier=version)
    L.create_alias(FunctionName=name,Name=alias,FunctionVersion=version)
    result=L.invoke(FunctionName=name,Qualifier=alias,InvocationType='RequestResponse',Payload=b'{}')
    if result.get('FunctionError') or json.load(result['Payload']).get('statusCode')!=503:raise SystemExit('Closed startup failed')
    print(L.create_function_url_config(FunctionName=name,Qualifier=alias,AuthType='AWS_IAM')['FunctionUrl'].rstrip('/'))
def arm():
    owned()
    if not all(re.fullmatch(r'[0-9a-f]{64}',v or '') for v in (a.device,a.challenge)):raise SystemExit('Device and challenge hashes required')
    expiry=a.expires_ms or 0; now=int(time.time()*1000)
    if not now+10000<expiry<=now+120000:raise SystemExit('Approval window invalid')
    if L.get_function_url_config(FunctionName=name,Qualifier=alias)['AuthType']!='AWS_IAM' or L.get_alias(FunctionName=name,Name=alias)['FunctionVersion']!=disabled_version():raise SystemExit('Close before arming')
    pub=json.loads(pathlib.Path('public-config.json').read_text())
    if not pub['GRIDLY_PUBLIC_API_KEY'].startswith('sb_publishable_'):raise SystemExit('Public routing key required')
    variables={k:pub[k] for k in ('GRIDLY_PUBLIC_API_KEY','GRIDLY_ENTITLEMENT_PUBLIC_SPKI')}
    variables.update(LABELS_ENABLED='true',LABELS_START_MS=str(now),LABELS_END_MS=str(expiry),LABELS_CHALLENGE_SHA256=a.challenge,LABELS_DEVICE_SHA256=a.device)
    manifest=json.loads(pathlib.Path('package-manifest.json').read_text())
    if manifest['revision']!=a.revision:raise SystemExit('Source mismatch')
    try:
        L.update_function_configuration(FunctionName=name,Environment={'Variables':variables});wait()
        v=L.publish_version(FunctionName=name,CodeSha256=manifest['CodeSha256'],Description='one challenge')['Version']
        L.get_waiter('published_version_active').wait(FunctionName=name,Qualifier=v,WaiterConfig={'Delay':1,'MaxAttempts':35})
        if time.time()*1000>=expiry-3000:raise SystemExit('Window expired')
        L.update_alias(FunctionName=name,Name=alias,FunctionVersion=v)
        L.add_permission(FunctionName=name,Qualifier=alias,StatementId='OwnerUrl',Action='lambda:InvokeFunctionUrl',Principal='*',FunctionUrlAuthType='NONE')
        L.add_permission(FunctionName=name,Qualifier=alias,StatementId='OwnerInvoke',Action='lambda:InvokeFunction',Principal='*',InvokedViaFunctionUrl=True)
        L.update_function_url_config(FunctionName=name,Qualifier=alias,AuthType='NONE')
        print('Send the approved tile now. Ctrl-C closes access immediately.',flush=True)
        time.sleep(max(0,expiry/1000-time.time()))
    finally:close()
if a.action=='deploy':deploy()
elif a.action=='arm':arm()
elif a.action=='close':close()
elif a.action=='url':
    owned();print(L.get_function_url_config(FunctionName=name,Qualifier=alias)['FunctionUrl'].rstrip('/'))
else:
    # Support cleanup after a partial create, checking each independent resource.
    if absent(L.get_function,FunctionName=name):
        owned();absent(L.delete_function_url_config,FunctionName=name,Qualifier=alias);L.delete_function(FunctionName=name)
    r=absent(I.get_role,RoleName=role)
    if r:
        if not tags.items()<=dict((t['Key'],t['Value']) for t in r['Role'].get('Tags',[])).items():raise SystemExit('Role mismatch')
        absent(I.delete_role_policy,RoleName=role,PolicyName='ExactPilot');I.delete_role(RoleName=role)
    listed=G.describe_log_groups(logGroupNamePrefix=group)['logGroups']
    if any(x['logGroupName']==group for x in listed):
        if not tags.items()<=G.list_tags_log_group(logGroupName=group)['tags'].items():raise SystemExit('Log group mismatch')
        G.delete_log_group(logGroupName=group)

