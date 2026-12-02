# 모바일 iOS 서명과 TestFlight 안내

이음오피스 모바일(`com.ieumoffice.mobile`)의 App Store용 IPA는 GitHub Actions `Mobile iOS TestFlight`(`.github/workflows/mobile-ios-testflight.yml`)를 손으로 실행해 만든다. Mac은 필요 없다. 풀 리퀘스트나 푸시로는 실행되지 않는다.

## 1. 저장소 Secret

| Secret 이름                   | 값                                                         | 언제 필요한가     |
| ----------------------------- | ---------------------------------------------------------- | ----------------- |
| `IOS_CERTIFICATE`             | Apple Distribution 인증서와 개인 키를 담은 `.p12`의 Base64 | 빌드              |
| `IOS_CERTIFICATE_PASSWORD`    | 그 `.p12`의 비밀번호                                       | 빌드              |
| `IOS_MOBILE_PROVISION`        | App Store용 프로비저닝 프로파일의 Base64                   | 빌드              |
| `APP_STORE_CONNECT_KEY_ID`    | App Store Connect API 키의 키 ID                           | TestFlight 올리기 |
| `APP_STORE_CONNECT_ISSUER_ID` | API 키 목록 위에 보이는 Issuer ID                          | TestFlight 올리기 |
| `APP_STORE_CONNECT_KEY_P8`    | 내려받은 `.p8` 파일의 글 전체                              | TestFlight 올리기 |

`.p12`, `.p8`, 비밀번호, 개인 키는 저장소에 커밋하지 않고 대화나 이슈에 붙이지 않는다. `.p8`은 한 번만 내려받을 수 있다.

## 2. 인증서 만들기(Windows)

Git Bash에서 저장소 밖의 폴더로 옮겨 실행한다.

```bash
openssl genrsa -out ios-dist.key 2048
openssl req -new -key ios-dist.key -out ios-dist.csr -subj "//CN=IeumOffice Distribution\C=KR"
```

1. [인증서 화면](https://developer.apple.com/account/resources/certificates/list)에서 **Apple Distribution**을 골라 `ios-dist.csr`을 올리고 `distribution.cer`을 받는다.
2. `.p12`로 묶는다. 비밀번호를 물으면 정한 값을 넣는다. macOS가 읽도록 옛 암호화 방식(`-legacy`)을 쓴다.

   ```bash
   openssl x509 -inform DER -in distribution.cer -out distribution.pem
   openssl pkcs12 -export -legacy -inkey ios-dist.key -in distribution.pem -out ios-dist.p12
   ```

3. [프로파일 화면](https://developer.apple.com/account/resources/profiles/list)에서 **App Store Connect** 종류로 `com.ieumoffice.mobile`과 위 인증서를 골라 만들고 받는다.
4. Secret을 등록한다.

   ```bash
   base64 -w0 ios-dist.p12 | gh secret set IOS_CERTIFICATE --repo pblsketch/ieumoffice
   base64 -w0 IeumOffice_App_Store.mobileprovision | gh secret set IOS_MOBILE_PROVISION --repo pblsketch/ieumoffice
   gh secret set IOS_CERTIFICATE_PASSWORD --repo pblsketch/ieumoffice
   ```

인증서와 프로파일은 1년마다 새로 만든다.

## 3. App Store Connect API 키

1. 계정 소유자가 App Store Connect → 사용자 및 액세스 → 통합에서 API **액세스 요청**을 한다.
2. 팀 키를 만들고 역할은 **앱 관리**로 한다. 빌드 올리기에 관리자 권한은 필요 없다.
3. 키 ID, Issuer ID, `.p8`을 위 Secret에 넣는다.

## 4. 실행

1. App Store Connect에 앱(`com.ieumoffice.mobile`)이 있어야 올릴 수 있다.
2. Actions → **Mobile iOS TestFlight** → **Run workflow**. 처음에는 `upload_testflight`를 끄고 IPA만 만들어 본다. TestFlight 올리기는 `main`에서 실행할 때만 된다(다른 가지에서 켜면 시작하자마자 멈춘다).
3. 빌드 번호(`CFBundleVersion`)는 실행 번호로 저절로 오른다. 앱 버전은 `tauri.conf.json`의 값이다.
4. 올린 뒤 TestFlight 내부 테스트 그룹에 iPad의 Apple 계정을 넣어 확인한다.
