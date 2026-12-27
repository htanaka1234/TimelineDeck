function OpenProcess(Access: Cardinal; Inherit: Boolean; PID: Cardinal): THandle;
  external 'OpenProcess@kernel32.dll stdcall';
function WaitForSingleObject(Handle: THandle; Timeout: Cardinal): Cardinal;
  external 'WaitForSingleObject@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean;
  external 'CloseHandle@kernel32.dll stdcall';

function IsAppUpdate: Boolean;
begin
  Result := WizardSilent and (StrToIntDef(ExpandConstant('{param:UPDATEPID|0}'), 0) > 0);
end;

function InitializeSetup: Boolean;
var
  Process: THandle;
begin
  Result := True;
  if not IsAppUpdate then Exit;
  Process := OpenProcess($00100000, False, StrToInt(ExpandConstant('{param:UPDATEPID}')));
  if Process = 0 then
    Result := DLLGetLastError = 87
  else begin
    Result := WaitForSingleObject(Process, 60000) = 0;
    CloseHandle(Process);
  end;
end;
