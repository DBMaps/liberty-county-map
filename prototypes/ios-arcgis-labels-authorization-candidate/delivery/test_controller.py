"""Offline controller regression tests. No AWS SDK, credentials or network."""
import ast, pathlib, unittest
from types import SimpleNamespace
from unittest.mock import MagicMock

src=pathlib.Path(__file__).with_name('pilot.py').read_text()
functions=[n for n in ast.parse(src).body if isinstance(n,ast.FunctionDef)]
class ClientError(Exception):
    pass
class ControllerTests(unittest.TestCase):
    def setUp(self):
        self.api=MagicMock()
        self.ns=dict(L=self.api,ClientError=ClientError,name='fixture',alias='owner',a=SimpleNamespace(revision='a'*40))
        exec(compile(ast.Module(body=functions,type_ignores=[]),'<controller>','exec'),self.ns)
        self.ns['owned']=MagicMock()
        self.ns['wait']=MagicMock()
        self.api.get_paginator.return_value.paginate.return_value=[dict(Versions=[dict(Version='1',Description='closed '+'a'*40)])]
        self.api.get_function_configuration.side_effect=lambda **kw: dict(Environment=dict(Variables=dict(LABELS_ENABLED='false' if 'Qualifier' in kw else 'true')),RevisionId='revision')
    def test_close_resets_url_permissions_alias_and_latest(self):
        self.ns['close']()
        self.api.update_function_url_config.assert_called_once_with(FunctionName='fixture',Qualifier='owner',AuthType='AWS_IAM')
        self.assertEqual([c.kwargs['StatementId'] for c in self.api.remove_permission.call_args_list],['OwnerUrl','OwnerInvoke'])
        self.api.update_alias.assert_called_once_with(FunctionName='fixture',Name='owner',FunctionVersion='1')
        self.assertEqual(self.api.update_function_configuration.call_args.kwargs['Environment']['Variables'],{'LABELS_ENABLED':'false'})
    def test_close_deletes_url_when_auth_switch_fails(self):
        self.api.update_function_url_config.side_effect=ClientError()
        self.ns['close']()
        self.api.delete_function_url_config.assert_called_once_with(FunctionName='fixture',Qualifier='owner')
    def test_no_concurrency_or_vpc_configuration(self):
        calls=[n.func.attr for n in ast.walk(ast.parse(src)) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute)]
        self.assertFalse(any('concurrency' in x for x in calls))
        self.assertNotIn('VpcConfig',src)
if __name__=='__main__':unittest.main()

